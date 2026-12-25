use super::*;

pub(super) fn run_job(
    state: &AppState,
    source: &LayerSource,
    job: &mut LayerJob,
    retry: Option<usize>,
) -> AppResult<()> {
    let dir = directory(state, &job.id);
    let original = dir.join("source.png");
    crate::media_storage::upload_generation_inputs(state, std::slice::from_ref(&source.source_path), false)?;
    let mut native_reference = None;
    if retry.is_none() {
        let image = read_canvas_edit_image(BufReader::new(fs::File::open(&source.source_path)?))?;
        let size = output_size(image.width(), image.height(), job.settings.resolution);
        // Native generation controls output resolution independently of the reference.
        if job.settings.analysis.is_none() && image.width().max(image.height()) < size[0].max(size[1]) {
            native_reference = Some(png_bytes(image.to_rgba8())?);
        }
        let image = fit(image, size);
        fs::create_dir_all(&dir)?;
        fs::write(&original, png_bytes(image)?)?;
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        if let Some(analysis) = &job.settings.analysis {
            let reply = chat(state, analysis, analysis_prompt(job.settings.layer_count),
                vec![source.source_path.clone()])?;
            job.layers = read_plan(&reply, job.settings.layer_count)?;
        }
        job.size = Some(size);
        job.status = JobStatus::Generating;
        update(&*lock(state)?, job)?;
    }
    let size = job.size.ok_or_else(|| invalid("分层画布尺寸缺失"))?;
    let original_path = original.to_string_lossy().into_owned();
    let image = match native_reference {
        Some(bytes) => bytes,
        None => fs::read(&original)?,
    };
    let (url, key) = {
        let conn = lock(state)?;
        let provider = providers::get(&conn, &job.settings.image.provider_id)?;
        let key = providers::read_active_key(&conn, &provider.id)?
            .ok_or_else(|| invalid("生图平台密钥已移除"))?;
        (provider.base_url, key)
    };
    let settings = job.settings.clone();
    if settings.analysis.is_none() {
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        let resolution = match settings.resolution {
            Resolution::OneK => "1K",
            Resolution::FourK => "4K",
            _ => "2K",
        };
        let parts = image_client::decompose_canvas_image(
            &url, &key, &settings.image.model, image, settings.layer_count, resolution,
            settings.stream_layers,
        ).map_err(invalid)?;
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        if settings.layer_count.is_some_and(|n| usize::from(n) != parts.len()) {
            job.error = Some(format!("模型实际返回 {} 层，与指定数量不同", parts.len()));
        }
        job.layers = save_native_layers(parts, size, &dir)?;
    } else {
        let render = LayerRender {
            job_id: job.id.clone(),
            revision: job.revision,
            size,
            original_path: &original_path,
            image: &image,
            directory: &dir,
            settings: &settings,
            url: &url,
            key: &key,
        };
        let indices = retry
            .map(|index| vec![index])
            .unwrap_or_else(|| (0..job.layers.len()).collect());
        for chunk in indices.chunks(usize::from(settings.concurrency)) {
            let requests: Vec<_> = chunk
                .iter()
                .map(|&index| (index, job.layers[index].clone()))
                .collect();
            std::thread::scope(|scope| -> AppResult<()> {
                let (send, receive) = mpsc::channel();
                for (index, layer) in requests {
                    let send = send.clone();
                    let render = &render;
                    scope.spawn(move || {
                        let result = render_layer(state, render, index, layer);
                        let _ = send.send((index, result));
                    });
                }
                drop(send);
                for (index, result) in receive {
                    job.layers[index] = result;
                    update(&*lock(state)?, job)?;
                }
                Ok(())
            })?;
        }
        if settings.preserve {
            studio::restore_background(job, &dir, retry)?;
        }
    }
    let paths: Vec<_> = job
        .layers
        .iter()
        .filter(|layer| !layer.hidden)
        .filter_map(|layer| layer.path.as_deref())
        .collect();
    if paths.is_empty() {
        return Err(invalid("分层未生成可用图片，可逐层重试。"));
    }
    let composite = dir.join(format!("preview-{}.png", uuid::Uuid::new_v4()));
    fs::write(&composite, png_bytes(compose(size, paths)?)?)?;
    job.composite_path = Some(composite.to_string_lossy().into_owned());
    if !running(state, &job.id, job.revision) {
        return Ok(());
    }
    if settings.analysis.is_some() {
        job.error = studio::compare(state, job, &original_path);
    }
    if settings.include_material_id && retry.is_none() {
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        // Publish the ordinary layers before requesting the optional pass.
        update(&*lock(state)?, job)?;
        let result = generate_material(&settings, &dir, size, &url, &key);
        if !running(state, &job.id, job.revision) {
            return Ok(());
        }
        match result {
            Ok(layer) => job.layers.push(layer),
            Err(error) => {
                let warning = format!("分层已保留，材质 ID 生成失败：{error}");
                job.error = Some(match job.error.take() {
                    Some(previous) => format!("{previous}。{warning}"),
                    None => warning,
                });
            }
        }
    }
    job.retry_layer = None;
    job.status = if job.error.is_some()
        || job
            .layers
            .iter()
            .any(|layer| layer.path.is_none() || layer.warning.is_some())
    {
        JobStatus::Partial
    } else {
        JobStatus::Complete
    };
    update(&*lock(state)?, job)?;
    Ok(())
}
