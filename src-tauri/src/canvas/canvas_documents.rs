use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek};
use std::path::Path;

use calamine::{Data, DataRef, Reader as WorkbookReader, Xls, Xlsx};
use quick_xml::events::{BytesStart, Event};
use quick_xml::name::ResolveResult;
use quick_xml::{NsReader, Reader, XmlVersion};
use serde::Serialize;
use serde_json::Value;
use zip::ZipArchive;

use crate::canvas_nodes::worker;
use crate::error::{AppError, AppResult};

const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_XML_BYTES: u64 = 8 * 1024 * 1024;
const MAX_CHARS: usize = 24_000;
const MAX_PDF_PAGES: usize = 50;
const MAX_SHEETS: usize = 8;
const MAX_ROWS: u32 = 80;
const MAX_COLUMNS: u32 = 30;

type DocumentArchive<'a> = ZipArchive<Cursor<&'a [u8]>>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDocumentPreview {
    text: String,
    truncated: bool,
}

#[derive(Default)]
struct PreviewText {
    text: String,
    chars: usize,
    truncated: bool,
}

impl PreviewText {
    fn append(&mut self, value: &str) {
        let remaining = MAX_CHARS - self.chars;
        if let Some((end, _)) = value.char_indices().nth(remaining) {
            self.text.push_str(&value[..end]);
            self.chars = MAX_CHARS;
            self.truncated = true;
        } else {
            self.text.push_str(value);
            self.chars += value.chars().count();
        }
    }

    fn full(&self) -> bool {
        self.chars == MAX_CHARS
    }

    fn finish(self) -> CanvasDocumentPreview {
        CanvasDocumentPreview {
            text: self.text.trim().into(),
            truncated: self.truncated,
        }
    }
}

fn invalid_document() -> AppError {
    AppError::Invalid("文件无法解析，请检查是否损坏或加密，并重新保存后上传".into())
}

fn conversion_required(extension: &str, target: &str) -> AppError {
    AppError::Invalid(format!(
        ".{extension} 暂不能读取文字，请在 WPS / Office 中另存为 .{target} 后重新上传"
    ))
}

fn read_limited(source: impl Read, limit: u64) -> AppResult<Vec<u8>> {
    let mut bytes = Vec::new();
    source.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(AppError::Invalid(
            "文件超过文字预览大小，请打开原文件查看".into(),
        ));
    }
    Ok(bytes)
}

fn archive(bytes: &[u8]) -> AppResult<DocumentArchive<'_>> {
    ZipArchive::new(Cursor::new(bytes)).map_err(|_| invalid_document())
}

fn entry(archive: &mut ZipArchive<impl Read + Seek>, name: &str) -> AppResult<Vec<u8>> {
    let part = archive.by_name(name).map_err(|_| invalid_document())?;
    read_limited(part, MAX_XML_BYTES)
}

fn append_xml_text(output: &mut PreviewText, event: Event<'_>) -> AppResult<()> {
    match event {
        Event::Text(value) => output.append(&value.xml10_content()),
        Event::CData(value) => output.append(&value.xml10_content()),
        Event::GeneralRef(reference) => {
            if let Some(character) = reference
                .resolve_char_ref()
                .map_err(|_| invalid_document())?
            {
                output.append(character.encode_utf8(&mut [0; 4]));
            } else if let Some(value) = quick_xml::escape::resolve_xml_entity(&reference) {
                output.append(value);
            }
        }
        _ => {}
    }
    Ok(())
}

fn word_text(bytes: &[u8], output: &mut PreviewText) -> AppResult<()> {
    let xml = entry(&mut archive(bytes)?, "word/document.xml")?;
    let mut reader = Reader::from_reader(xml.as_slice());
    let mut in_text = false;
    loop {
        let event = reader.read_event().map_err(|_| invalid_document())?;
        match event {
            Event::Start(tag) if tag.local_name().as_ref() == "t" => in_text = true,
            Event::End(tag) => match tag.local_name().as_ref() {
                "t" => in_text = false,
                "p" => output.append("\n"),
                _ => {}
            },
            Event::Empty(tag) => match tag.local_name().as_ref() {
                "tab" => output.append("\t"),
                "br" | "cr" => output.append("\n"),
                _ => {}
            },
            Event::Eof => break,
            Event::DocType(_) => return Err(invalid_document()),
            value if in_text => append_xml_text(output, value)?,
            _ => {}
        }
        if output.full() {
            output.truncated = true;
            break;
        }
    }
    Ok(())
}

const OFFICE_RELS: [&str; 2] = [
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
];
const DRAWINGML: [&str; 2] = [
    "http://schemas.openxmlformats.org/drawingml/2006/main",
    "http://purl.oclc.org/ooxml/drawingml/main",
];
const PRESENTATIONML: [&str; 2] = [
    "http://schemas.openxmlformats.org/presentationml/2006/main",
    "http://purl.oclc.org/ooxml/presentationml/main",
];

fn xml_attribute(tag: &BytesStart<'_>, name: &str) -> AppResult<Option<String>> {
    tag.try_get_attribute(name)
        .map_err(|_| invalid_document())?
        .map(|attr| {
            attr.normalized_value(XmlVersion::Implicit1_0)
                .map(|value| value.into_owned())
                .map_err(|_| invalid_document())
        })
        .transpose()
}

fn relationship_targets(xml: &[u8], kind: &str) -> AppResult<BTreeMap<String, String>> {
    let mut reader = Reader::from_reader(xml);
    let mut targets = BTreeMap::new();
    loop {
        match reader.read_event().map_err(|_| invalid_document())? {
            Event::Start(tag) | Event::Empty(tag)
                if tag.local_name().as_ref() == "Relationship" =>
            {
                let Some(role) = xml_attribute(&tag, "Type")? else {
                    continue;
                };
                let Some((prefix, name)) = role.rsplit_once('/') else {
                    continue;
                };
                if name != kind
                    || !OFFICE_RELS.contains(&prefix)
                    || xml_attribute(&tag, "TargetMode")?.as_deref() == Some("External")
                {
                    continue;
                }
                let id = xml_attribute(&tag, "Id")?.ok_or_else(invalid_document)?;
                let target = xml_attribute(&tag, "Target")?.ok_or_else(invalid_document)?;
                if targets.insert(id, target).is_some() {
                    return Err(invalid_document());
                }
            }
            Event::Eof => return Ok(targets),
            Event::DocType(_) => return Err(invalid_document()),
            _ => {}
        }
    }
}

fn package_target(directory: &str, target: &str) -> AppResult<String> {
    if target.is_empty() || target.contains(['\\', ':', '?', '#', '\0']) {
        return Err(invalid_document());
    }
    let mut parts: Vec<_> = if target.starts_with('/') || directory.is_empty() {
        Vec::new()
    } else {
        directory.split('/').collect()
    };
    for part in target.trim_start_matches('/').split('/') {
        match part {
            "." => {}
            ".." if parts.pop().is_some() => {}
            "" | ".." => return Err(invalid_document()),
            _ => parts.push(part),
        }
    }
    if parts.is_empty() {
        return Err(invalid_document());
    }
    Ok(parts.join("/"))
}

fn slide_order(xml: &[u8]) -> AppResult<Vec<String>> {
    let mut reader = NsReader::from_reader(xml);
    let mut in_slides = false;
    let mut ids = Vec::new();
    let mut root = false;
    loop {
        match reader.read_event().map_err(|_| invalid_document())? {
            Event::Start(tag) | Event::Empty(tag) if !root => {
                let (namespace, local) = reader.resolver().resolve_element(tag.name());
                if local.as_ref() != "presentation"
                    || !matches!(namespace, ResolveResult::Bound(ns) if PRESENTATIONML.contains(&ns.as_ref()))
                {
                    return Err(invalid_document());
                }
                root = true;
            }
            Event::Start(tag) if tag.local_name().as_ref() == "sldIdLst" => in_slides = true,
            Event::End(tag) if tag.local_name().as_ref() == "sldIdLst" => in_slides = false,
            Event::Start(tag) | Event::Empty(tag)
                if in_slides && tag.local_name().as_ref() == "sldId" =>
            {
                let mut relationship_id = None;
                for attribute in tag.attributes() {
                    let attribute = attribute.map_err(|_| invalid_document())?;
                    let (namespace, local) = reader.resolver().resolve_attribute(attribute.key);
                    if local.as_ref() == "id"
                        && matches!(namespace, ResolveResult::Bound(ns) if OFFICE_RELS.contains(&ns.as_ref()))
                    {
                        relationship_id = Some(
                            attribute
                                .normalized_value(XmlVersion::Implicit1_0)
                                .map_err(|_| invalid_document())?
                                .into_owned(),
                        );
                        break;
                    }
                }
                ids.push(relationship_id.ok_or_else(invalid_document)?);
            }
            Event::Eof => {
                return if root {
                    Ok(ids)
                } else {
                    Err(invalid_document())
                };
            }
            Event::DocType(_) => return Err(invalid_document()),
            _ => {}
        }
    }
}

fn append_slide_paragraphs(xml: &[u8], output: &mut PreviewText) -> AppResult<()> {
    let mut reader = NsReader::from_reader(xml);
    let mut paragraph = PreviewText::default();
    let mut in_text = false;
    loop {
        let (namespace, event) = reader
            .read_resolved_event()
            .map_err(|_| invalid_document())?;
        let drawing =
            matches!(namespace, ResolveResult::Bound(ns) if DRAWINGML.contains(&ns.as_ref()));
        match event {
            Event::Start(tag) if drawing && tag.local_name().as_ref() == "t" => in_text = true,
            Event::Start(tag) | Event::Empty(tag)
                if drawing && tag.local_name().as_ref() == "br" =>
            {
                paragraph.append("\n")
            }
            Event::End(tag) if drawing => match tag.local_name().as_ref() {
                "t" => in_text = false,
                "p" => {
                    let text = std::mem::take(&mut paragraph).finish();
                    if !text.text.is_empty() {
                        output.append("\n");
                        output.append(&text.text);
                    }
                    output.truncated |= text.truncated;
                }
                _ => {}
            },
            Event::Eof => return Ok(()),
            Event::DocType(_) => return Err(invalid_document()),
            event if in_text => append_xml_text(&mut paragraph, event)?,
            _ => {}
        }
        if output.full() {
            output.truncated = true;
            return Ok(());
        }
    }
}

fn presentation_text(source: impl Read + Seek, output: &mut PreviewText) -> AppResult<()> {
    let mut package = ZipArchive::new(source).map_err(|_| invalid_document())?;
    let root_part = entry(&mut package, "_rels/.rels")?;
    let roots = relationship_targets(&root_part, "officeDocument")?;
    let target = roots
        .values()
        .next()
        .filter(|_| roots.len() == 1)
        .ok_or_else(invalid_document)?;
    let main = package_target("", target)?;
    let ids = slide_order(&entry(&mut package, &main)?)?;
    if ids.is_empty() {
        return Ok(());
    }
    let (directory, filename) = main.rsplit_once('/').unwrap_or(("", &main));
    let prefix = if directory.is_empty() {
        String::new()
    } else {
        format!("{directory}/")
    };
    let rels = entry(&mut package, &format!("{prefix}_rels/{filename}.rels"))?;
    let targets = relationship_targets(&rels, "slide")?;
    let mut remaining_xml = MAX_FILE_BYTES;
    for (index, id) in ids.iter().enumerate() {
        let target = targets.get(id).ok_or_else(invalid_document)?;
        let slide = entry(&mut package, &package_target(directory, target)?)?;
        let Some(available) = remaining_xml.checked_sub(slide.len() as u64) else {
            output.truncated = true;
            break;
        };
        remaining_xml = available;
        if index > 0 {
            output.append("\n");
        }
        output.append(&format!("第 {} 页", index + 1));
        append_slide_paragraphs(&slide, output)?;
        if output.full() {
            break;
        }
    }
    Ok(())
}

fn pdf_text(bytes: &[u8], output: &mut PreviewText) -> AppResult<()> {
    let limit = MAX_XML_BYTES as usize;
    let pdf = lopdf::Document::load_mem_with_options(
        bytes,
        lopdf::LoadOptions::with_max_decompressed_size(limit),
    )
    .map_err(|_| invalid_document())?;
    let pages = pdf.get_pages();
    let mut extracted = 0;
    for &page in pages.keys().take(MAX_PDF_PAGES) {
        let Ok(text) = pdf.extract_text_with_limit(&[page], limit) else {
            continue;
        };
        extracted += 1;
        let text = text.trim();
        if !text.is_empty() {
            if !output.text.is_empty() {
                output.append("\n\n");
            }
            output.append(&format!("第 {page} 页\n"));
            output.append(text);
        }
        if output.full() {
            break;
        }
    }
    if !pages.is_empty() && extracted == 0 {
        return Err(invalid_document());
    }
    output.truncated |= extracted < pages.len();
    Ok(())
}

fn sheet_row(output: &mut PreviewText, row: u32, cells: &[(u32, String)]) {
    if cells.is_empty() {
        return;
    }
    output.append(&format!("\n第 {} 行：", row + 1));
    for (index, (column, value)) in cells.iter().enumerate() {
        if index != 0 {
            output.append("  ");
        }
        let first = if *column >= 26 { "A" } else { "" };
        let last = char::from(b'A' + (*column % 26) as u8);
        output.append(&format!("{first}{last}{}=", row + 1));
        output.append(value);
    }
}

fn spreadsheet_text(bytes: &[u8], name: &str, output: &mut PreviewText) -> AppResult<()> {
    output.append(&format!("Excel 工作簿：{name}"));
    if bytes.starts_with(b"PK") {
        if archive(bytes)?
            .decompressed_size()
            .is_none_or(|size| size > u128::from(MAX_FILE_BYTES) * 2)
        {
            return Err(AppError::Invalid("工作簿内容过大，请打开原文件查看".into()));
        }
        let mut workbook: Xlsx<_> =
            calamine::open_workbook_from_rs(Cursor::new(bytes)).map_err(|_| invalid_document())?;
        let names = workbook.sheet_names();
        output.truncated |= names.len() > MAX_SHEETS;
        for (index, sheet) in names.into_iter().take(MAX_SHEETS).enumerate() {
            output.append(&format!("\n\n工作表 {}：{sheet}", index + 1));
            let mut reader = workbook
                .worksheet_cells_reader(&sheet)
                .map_err(|_| invalid_document())?;
            let mut current = 0;
            let mut row = Vec::new();
            while let Some(cell) = reader.next_cell().map_err(|_| invalid_document())? {
                let (y, x) = cell.get_position();
                if y >= MAX_ROWS {
                    output.truncated = true;
                    break;
                }
                if y != current {
                    sheet_row(output, current, &row);
                    if output.full() {
                        return Ok(());
                    }
                    current = y;
                    row.clear();
                }
                if !matches!(cell.get_value(), DataRef::Empty) {
                    if x < MAX_COLUMNS {
                        row.push((x, Data::from(cell.get_value().clone()).to_string()));
                    } else {
                        output.truncated = true;
                    }
                }
            }
            sheet_row(output, current, &row);
            if output.full() {
                break;
            }
        }
    } else {
        let mut workbook: Xls<_> =
            calamine::open_workbook_from_rs(Cursor::new(bytes)).map_err(|_| invalid_document())?;
        let names = workbook.sheet_names();
        output.truncated |= names.len() > MAX_SHEETS;
        for (index, sheet) in names.into_iter().take(MAX_SHEETS).enumerate() {
            output.append(&format!("\n\n工作表 {}：{sheet}", index + 1));
            let range = workbook
                .worksheet_range(&sheet)
                .map_err(|_| invalid_document())?;
            let mut rows: BTreeMap<u32, Vec<(u32, String)>> = BTreeMap::new();
            let (top, left) = range.start().unwrap_or_default();
            for (row, column, value) in range.used_cells() {
                let (y, x) = (top + row as u32, left + column as u32);
                if y < MAX_ROWS && x < MAX_COLUMNS {
                    rows.entry(y).or_default().push((x, value.to_string()));
                } else {
                    output.truncated = true;
                }
            }
            for (row, cells) in rows {
                sheet_row(output, row, &cells);
            }
            if output.full() {
                break;
            }
        }
    }
    Ok(())
}

fn mind_topic(output: &mut PreviewText, topic: &Value, depth: usize) {
    if output.full() {
        return;
    }
    if let Some(title) = topic.get("title").and_then(Value::as_str) {
        output.append("\n");
        output.append(&"  ".repeat(depth));
        output.append("- ");
        output.append(title);
    }
    for kind in ["attached", "detached"] {
        if let Some(children) = topic["children"][kind].as_array() {
            for child in children {
                mind_topic(output, child, depth + 1);
            }
        }
    }
}

fn mind_map_text(bytes: &[u8], output: &mut PreviewText) -> AppResult<()> {
    let mut archive = archive(bytes)?;
    if archive.index_for_name("content.json").is_some() {
        let json = entry(&mut archive, "content.json")?;
        let sheets: Vec<Value> = serde_json::from_slice(&json).map_err(|_| invalid_document())?;
        for sheet in sheets {
            if output.full() {
                break;
            }
            if !output.text.is_empty() {
                output.append("\n\n");
            }
            if let Some(title) = sheet["title"].as_str() {
                output.append(&format!("工作表：{title}"));
            }
            mind_topic(output, &sheet["rootTopic"], 0);
        }
    } else {
        let xml = entry(&mut archive, "content.xml")?;
        let mut reader = Reader::from_reader(xml.as_slice());
        let mut parents = Vec::new();
        let mut depth = 0usize;
        let mut in_title = false;
        loop {
            match reader.read_event().map_err(|_| invalid_document())? {
                Event::Start(tag) => {
                    let local = tag.local_name();
                    match local.as_ref() {
                        "topic" => depth += 1,
                        "title" if parents.last().is_some_and(|parent| parent == "sheet") => {
                            if !output.text.is_empty() {
                                output.append("\n\n");
                            }
                            output.append("工作表：");
                            in_title = true;
                        }
                        "title" if parents.last().is_some_and(|parent| parent == "topic") => {
                            output.append("\n");
                            output.append(&"  ".repeat(depth.saturating_sub(1).min(64)));
                            output.append("- ");
                            in_title = true;
                        }
                        _ => {}
                    }
                    parents.push(local.as_ref().to_owned());
                }
                Event::End(tag) => {
                    match tag.local_name().as_ref() {
                        "topic" => depth = depth.saturating_sub(1),
                        "title" => in_title = false,
                        _ => {}
                    }
                    parents.pop();
                }
                Event::Eof => break,
                Event::DocType(_) => return Err(invalid_document()),
                value if in_title => append_xml_text(output, value)?,
                _ => {}
            }
            if output.full() {
                break;
            }
        }
    }
    Ok(())
}

fn inspect_document(path: &Path) -> AppResult<CanvasDocumentPreview> {
    let file_kind = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let limit = match file_kind.as_str() {
        "pdf" | "doc" | "docx" | "wps" | "xlsx" | "xls" | "et" | "ppt" | "pptx" | "dps"
        | "xmind" => MAX_FILE_BYTES,
        "csv" | "tsv" | "txt" => 1024 * 1024,
        _ => {
            return Err(AppError::Invalid(
                "此格式暂不支持文字预览，请打开原文件查看".into(),
            ));
        }
    };
    let file = File::open(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::Invalid("找不到原文件，请更换素材后重试".into())
        } else {
            AppError::Invalid("无法读取原文件，请检查文件权限后重试".into())
        }
    })?;
    if !file.metadata()?.is_file() {
        return Err(invalid_document());
    }
    match file_kind.as_str() {
        "doc" => return Err(conversion_required("doc", "docx")),
        "ppt" | "dps" => return Err(conversion_required(&file_kind, "pptx")),
        _ => {}
    }
    let mut output = PreviewText::default();
    if file_kind == "pptx" {
        presentation_text(BufReader::new(file), &mut output)?;
        return Ok(output.finish());
    }
    let bytes = read_limited(file, limit)?;
    match file_kind.as_str() {
        "pdf" => pdf_text(&bytes, &mut output)?,
        "docx" => word_text(&bytes, &mut output)?,
        "wps" if bytes.starts_with(b"PK") => word_text(&bytes, &mut output)?,
        "wps" => return Err(conversion_required("wps", "docx")),
        "xlsx" | "xls" | "et" => spreadsheet_text(
            &bytes,
            &path.file_name().unwrap_or_default().to_string_lossy(),
            &mut output,
        )?,
        "xmind" => mind_map_text(&bytes, &mut output)?,
        _ => {
            let text = std::str::from_utf8(&bytes)
                .map_err(|_| AppError::Invalid("请将文本另存为 UTF-8 后重新上传".into()))?;
            output.append(text.trim_start_matches('\u{feff}').trim());
        }
    }
    Ok(output.finish())
}

#[tauri::command]
pub async fn inspect_canvas_document(path: String) -> AppResult<CanvasDocumentPreview> {
    worker(move || inspect_document(Path::new(&path))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

    fn packed(parts: &[(&str, &str)]) -> Vec<u8> {
        let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
        let settings = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for &(name, text) in parts {
            archive.start_file(name, settings).unwrap();
            archive.write_all(text.as_bytes()).unwrap();
        }
        archive.finish().unwrap().into_inner()
    }

    #[test]
    fn legacy_office_preview_names_the_format_to_save() {
        let directory = std::env::temp_dir().join(format!("xm-office-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        for (suffix, target) in [
            ("doc", "docx"),
            ("wps", "docx"),
            ("ppt", "pptx"),
            ("dps", "pptx"),
        ] {
            let file = directory.join(format!("测试.{suffix}"));
            let missing = inspect_document(&file).unwrap_err().to_string();
            assert!(missing.contains("找不到原文件"));

            std::fs::write(&file, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).unwrap();
            let unsupported = inspect_document(&file).unwrap_err().to_string();
            std::fs::remove_file(&file).unwrap();
            assert!(unsupported.contains(&format!(".{suffix} 暂不能读取文字")));
            assert!(unsupported.contains(&format!("另存为 .{target} 后重新上传")));
        }
        std::fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn presentation_resolves_slide_order_and_keeps_blank_and_hidden_pages() {
        let root = format!(
            r#"<Relationships><Relationship Id="doc" Type="{}/officeDocument" Target="/deck/main.xml"/></Relationships>"#,
            OFFICE_RELS[0]
        );
        let document = format!(
            r#"<p:presentation xmlns:p="{}" xmlns:ref="{}"><p:sldIdLst><p:sldId id="256" ref:id="third"/><p:sldId id="257" ref:id="blank"/><p:sldId id="258" ref:id="first"/></p:sldIdLst></p:presentation>"#,
            PRESENTATIONML[0], OFFICE_RELS[0]
        );
        let relations = format!(
            r#"<Relationships><Relationship Id="first" Type="{0}/slide" Target="slides/slide1.xml"/><Relationship Id="blank" Type="{0}/slide" Target="/deck/slides/slide2.xml"/><Relationship Id="third" Type="{0}/slide" Target="../slides/slide3.xml"/></Relationships>"#,
            OFFICE_RELS[0]
        );
        let third = format!(
            r#"<p:sld xmlns:p="{}" xmlns:a="{}"><a:p><a:r><a:t>先读这一页 </a:t></a:r><a:r><a:t>&amp; 第一段</a:t></a:r></a:p><a:p/><a:p><a:r><a:t>第二段</a:t></a:r></a:p></p:sld>"#,
            PRESENTATIONML[0], DRAWINGML[0]
        );
        let first = format!(
            r#"<p:sld xmlns:p="{}" xmlns:a="{}" show="0"><a:p><a:r><a:t>隐藏幻灯片</a:t></a:r></a:p></p:sld>"#,
            PRESENTATIONML[0], DRAWINGML[0]
        );
        let blank = format!(r#"<p:sld xmlns:p="{}"/>"#, PRESENTATIONML[0]);
        let contents = packed(&[
            ("_rels/.rels", &root),
            ("deck/main.xml", &document),
            ("deck/_rels/main.xml.rels", &relations),
            ("deck/slides/slide1.xml", &first),
            ("deck/slides/slide2.xml", &blank),
            ("slides/slide3.xml", &third),
        ]);
        let mut output = PreviewText::default();
        presentation_text(Cursor::new(contents), &mut output).unwrap();
        let preview = output.finish();
        assert_eq!(
            preview.text,
            "第 1 页\n先读这一页 & 第一段\n第二段\n第 2 页\n第 3 页\n隐藏幻灯片"
        );
        assert!(!preview.truncated);
        assert!(
            presentation_text(
                Cursor::new(b"not a presentation"),
                &mut PreviewText::default()
            )
            .is_err()
        );
    }

    #[test]
    fn presentation_rejects_missing_and_external_slide_parts() {
        let root = format!(
            r#"<Relationships><Relationship Id="doc" Type="{}/officeDocument" Target="ppt/presentation.xml"/></Relationships>"#,
            OFFICE_RELS[0]
        );
        let document = format!(
            r#"<p:presentation xmlns:p="{}" xmlns:r="{}"><p:sldIdLst><p:sldId id="256" r:id="slide"/></p:sldIdLst></p:presentation>"#,
            PRESENTATIONML[0], OFFICE_RELS[0]
        );
        for attributes in [
            r#"Target="slides/not-present.xml""#,
            r#"TargetMode="External" Target="https://invalid.example/slide.xml""#,
        ] {
            let relations = format!(
                r#"<Relationships><Relationship Id="slide" Type="{}/slide" {attributes}/></Relationships>"#,
                OFFICE_RELS[0]
            );
            let contents = packed(&[
                ("_rels/.rels", &root),
                ("ppt/presentation.xml", &document),
                ("ppt/_rels/presentation.xml.rels", &relations),
            ]);
            assert!(presentation_text(Cursor::new(contents), &mut PreviewText::default()).is_err());
        }
    }

    #[test]
    fn word_preview_preserves_paragraphs_entities_and_line_breaks() {
        let source = packed(&[(
            "word/document.xml",
            r#"<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>商品 &amp; &#x5B57;</w:t><w:br/><w:t>第二行</w:t></w:r></w:p><w:p><w:r><w:t>新段落</w:t></w:r></w:p></w:body></w:document>"#,
        )]);
        let mut output = PreviewText::default();
        word_text(&source, &mut output).unwrap();
        let preview = output.finish();
        assert_eq!(preview.text, "商品 & 字\n第二行\n新段落");
        assert!(!preview.truncated);
        assert!(word_text(b"not an archive", &mut PreviewText::default()).is_err());
    }

    #[test]
    fn workbook_preview_uses_actual_coordinates_and_stops_at_its_bounds() {
        let source = packed(&[
            (
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
            ),
            (
                "xl/workbook.xml",
                r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="商品" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
            ),
            (
                "xl/worksheets/sheet1.xml",
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="C2" t="inlineStr"><is><t>亮面</t></is></c><c r="AD2"><v>42</v></c><c r="AE2"><v>75</v></c></row><row r="81"><c r="A81"><v>81</v></c></row></sheetData></worksheet>"#,
            ),
        ]);
        let mut output = PreviewText::default();
        spreadsheet_text(&source, "表格.xlsx", &mut output).unwrap();
        let preview = output.finish();
        assert_eq!(
            preview.text,
            "Excel 工作簿：表格.xlsx\n\n工作表 1：商品\n第 2 行：C2=亮面  AD2=42"
        );
        assert!(preview.truncated);
    }

    #[test]
    fn mind_map_previews_json_and_xml_with_hierarchy() {
        let json = r#"[{"title":"配色","rootTopic":{"title":"主色","children":{"attached":[{"title":"蓝色"}]}}}]"#;
        let xml = "<xmap-content><sheet><title>配色</title><topic><title>主色</title><children><topics><topic><title>蓝色</title></topic></topics></children></topic></sheet></xmap-content>";
        for (name, map) in [("content.json", json), ("content.xml", xml)] {
            let mut output = PreviewText::default();
            mind_map_text(&packed(&[(name, map)]), &mut output).unwrap();
            assert_eq!(output.finish().text, "工作表：配色\n- 主色\n  - 蓝色");
        }
    }

    #[test]
    fn pdf_preview_keeps_page_numbers_and_skips_pages_without_text() {
        use lopdf::{Document, Object, Stream, dictionary};
        let mut pdf = Document::with_version("1.4");
        let pages = pdf.new_object_id();
        let font = pdf.add_object(
            dictionary! {"Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica"},
        );
        let mut children = Vec::new();
        for content in ["", "BT /F1 16 Tf 10 10 Td (PDF preview) Tj ET"] {
            let stream = pdf.add_object(Stream::new(dictionary! {}, content.as_bytes().to_vec()));
            let page = pdf.add_object(dictionary! {
                "Type" => "Page", "Parent" => pages, "Contents" => stream,
                "Resources" => dictionary! {"Font" => dictionary! {"F1" => font}},
            });
            children.push(Object::Reference(page));
        }
        pdf.objects.insert(pages, dictionary! {
            "Type" => "Pages", "Kids" => children, "Count" => 2, "MediaBox" => vec![0.into(), 0.into(), 80.into(), 80.into()],
        }.into());
        let root = pdf.add_object(dictionary! {"Type" => "Catalog", "Pages" => pages});
        pdf.trailer.set("Root", root);
        let mut bytes = Vec::new();
        pdf.save_to(&mut bytes).unwrap();
        let mut output = PreviewText::default();
        pdf_text(&bytes, &mut output).unwrap();
        assert_eq!(output.finish().text, "第 2 页\nPDF preview");
    }

    #[test]
    fn preview_limit_truncates_at_a_complete_unicode_character() {
        let mut output = PreviewText::default();
        output.append(&"甲".repeat(MAX_CHARS - 1));
        output.append("𠀀乙");
        let preview = output.finish();
        assert_eq!(preview.text.chars().count(), MAX_CHARS);
        assert!(preview.text.ends_with('𠀀'));
        assert!(preview.truncated);
    }
}
