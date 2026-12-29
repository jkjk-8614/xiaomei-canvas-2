use super::*;
use image::DynamicImage;

#[test]
fn commerce_image_exports_are_discovered_under_uploaded_assets() {
    let root = std::env::temp_dir().join(format!("xm-commerce-{}", uuid::Uuid::new_v4()));
    let asset_root = root.join("图片空间");
    let data_dir = root.join("应用数据");
    let conn = crate::db::open_in_memory().unwrap();
    let state = AppState::new(conn, asset_root.clone(), data_dir.clone()).unwrap();
    let product = "商品/标题_12345";
    let asset_folder = PathBuf::from("上传素材").join("图片").join("商品_标题_12345");
    let image_dir = commerce_export_directory(&state, CommerceExportKind::Images, product);
    assert_eq!(image_dir, asset_root.join(&asset_folder));
    assert_eq!(
        commerce_export_directory(&state, CommerceExportKind::DetailLong, product),
        image_dir
    );

    std::fs::create_dir_all(&image_dir).unwrap();
    let image_path = image_dir.join("主图_01.png");
    DynamicImage::new_rgb8(2, 2).save(&image_path).unwrap();
    let conn = crate::commands::lock(&state).unwrap();
    let indexed = crate::assets::indexed_paths(&conn).unwrap();
    let (discovered, skipped) = crate::assets::scan_directory(&asset_root, &indexed).unwrap();
    assert_eq!(skipped, 0);
    assert_eq!(
        crate::assets::register_discovered(&conn, discovered).unwrap(),
        1
    );
    let asset = crate::assets::list(&conn, false).unwrap().pop().unwrap();
    assert_eq!(asset.folder, asset_folder.to_string_lossy());
    assert_eq!(PathBuf::from(asset.path), image_path);
    std::fs::remove_file(image_path).unwrap();
    std::fs::remove_dir(image_dir).unwrap();
    std::fs::remove_dir(asset_root.join("上传素材").join("图片")).unwrap();
    std::fs::remove_dir(asset_root.join("上传素材")).unwrap();
    std::fs::remove_dir(asset_root).unwrap();
    std::fs::remove_dir(root).unwrap();

    for kind in [
        CommerceExportKind::Info,
        CommerceExportKind::SkuList,
        CommerceExportKind::Video,
        CommerceExportKind::Feedback,
    ] {
        assert_eq!(
            commerce_export_directory(&state, kind, product),
            data_dir
                .join("outputs")
                .join("commerce_exports")
                .join("商品_标题_12345")
        );
    }
}

#[test]
fn browser_rejects_application_origins_and_credential_urls() {
    let development = Url::parse("http://localhost:1420/").unwrap();
    for input in [
        "file:///C:/test.html",
        "https://tauri.localhost/",
        "http://localhost:1420/",
        "https://user:pass@example.test",
    ] {
        assert!(!remote_page(
            &Url::parse(input).unwrap(),
            Some(&development)
        ));
    }
    assert!(remote_page(
        &Url::parse("http://localhost:1421/").unwrap(),
        Some(&development)
    ));
    assert!(remote_page(
        &Url::parse("https://item.taobao.com/item.htm?id=12345").unwrap(),
        Some(&development)
    ));
}

#[test]
fn tab_label_validates_identifier_charset() {
    assert_eq!(tab_label("tab-1_abc").unwrap(), "commerce-tab-tab-1_abc");
    assert!(tab_label("").is_err());
    assert!(tab_label("../bad").is_err());
    assert!(tab_label("tab with space").is_err());
}

#[test]
fn public_fetch_url_blocks_loopback_and_private_ips() {
    for blocked in [
        "http://localhost:8080/a",
        "http://127.0.0.1/a",
        "http://192.168.1.5/a",
        "http://10.0.0.2/a",
        "http://[::1]/a",
    ] {
        assert!(!is_public_fetch_url(&Url::parse(blocked).unwrap(), None));
    }
    assert!(is_public_fetch_url(
        &Url::parse("https://item.taobao.com/item.htm?id=1").unwrap(),
        None
    ));
}

#[test]
fn extract_page_meta_parses_og_tags_and_resolves_relative_images() {
    let base = Url::parse("https://detail.1688.com/offer/42.html").unwrap();
    let html = r#"
      <html>
        <head>
          <title>有机速冻娃娃鱼块 &amp; 礼盒装</title>
          <meta property="og:title" content="庆元有机速冻娃娃鱼块 500g" />
          <meta name="description" content="鲜嫩免切，冷链直达" />
          <meta property="og:image" content="//img.alicdn.com/main1.jpg" />
        </head>
        <body>
          <img data-src="//img.alicdn.com/detail1.jpg" />
          <img src="/assets/detail2.png" />
          <img src="data:image/png;base64,AAAA" />
        </body>
      </html>
    "#;
    let meta = extract_page_meta(&base, html);
    assert_eq!(meta.title, "庆元有机速冻娃娃鱼块 500g");
    assert_eq!(meta.description, "鲜嫩免切，冷链直达");
    assert_eq!(
        meta.images,
        vec![
            "https://img.alicdn.com/main1.jpg",
            "https://img.alicdn.com/detail1.jpg",
            "https://detail.1688.com/assets/detail2.png",
        ]
    );

    let taobao = Url::parse("https://item.taobao.com/item.htm?id=42").unwrap();
    let meta = extract_page_meta(&taobao, html);
    assert_eq!(meta.images, ["https://img.alicdn.com/main1.jpg"]);
}

#[test]
fn parse_webview_snapshot_accepts_object_and_double_encoded_json() {
    let raw = r#"{"url":"https://item.taobao.com/item.htm?id=10580324487178","itemId":"10580324487178","category":"个护家清 / 湿巾","title":"维达湿巾","price":"2.01","sales":"已售 2万+","skus":["1包","3包"],"skuImages":["https://img.alicdn.com/sku1.jpg"],"mainImages":["https://img.alicdn.com/1.jpg"]}"#;
    let snap = parse_webview_snapshot(raw).unwrap();
    assert_eq!(snap.item_id, "10580324487178");
    assert_eq!(snap.category, "个护家清 / 湿巾");
    assert_eq!(snap.title, "维达湿巾");
    assert_eq!(snap.price, "2.01");
    assert_eq!(snap.skus.len(), 2);
    assert_eq!(snap.sku_images.len(), 1);

    let wrapped = serde_json::to_string(raw).unwrap();
    let snap2 = parse_webview_snapshot(&wrapped).unwrap();
    assert_eq!(snap2.sales, "已售 2万+");
}

#[test]
fn sanitize_export_folder_strips_unsafe_characters() {
    assert_eq!(sanitize_export_folder("../foo:bar*baz?"), "foo_bar_baz");
    assert_eq!(sanitize_export_folder("   ...   "), "未命名商品");
    assert_eq!(sanitize_export_folder("维达湿巾_1058032"), "维达湿巾_1058032");
}

#[test]
fn merge_structured_reviews_and_qa_deduplicates_and_enriches() {
    let b1 = vec![CommerceReviewItem {
        id: "r1".into(),
        author: "匿名买家".into(),
        vip_tag: "".into(),
        date: "2026-11-17".into(),
        sku: "".into(),
        rating: "".into(),
        content: "纸张质感很好，挂墙上很喜庆".into(),
        append_content: "".into(),
        merchant_reply: "".into(),
        images: vec!["https://img.alicdn.com/a.jpg".into()],
    }];
    let b2 = vec![
        CommerceReviewItem {
            id: "r1-rich".into(),
            author: "林**木".into(),
            vip_tag: "88VIP".into(),
            date: "2026-11-17".into(),
            sku: "已购：普陀山挂历".into(),
            rating: "".into(),
            content: "纸张质感很好，挂墙上很喜庆".into(),
            append_content: "挂了一个月没卷边".into(),
            merchant_reply: "感谢支持".into(),
            images: vec!["https://img.alicdn.com/b.jpg".into()],
        },
        CommerceReviewItem {
            id: "r2".into(),
            author: "陈**".into(),
            vip_tag: "".into(),
            date: "2026-11-18".into(),
            sku: "".into(),
            rating: "".into(),
            content: "印刷清晰，送人有面子".into(),
            append_content: "".into(),
            merchant_reply: "".into(),
            images: vec![],
        },
    ];
    let merged = merge_review_items(&[b1, b2], 50);
    assert_eq!(merged.len(), 2);
    assert_eq!(merged[0].author, "林**木");
    assert_eq!(merged[0].vip_tag, "88VIP");
    assert_eq!(merged[0].append_content, "挂了一个月没卷边");
    assert_eq!(merged[0].images.len(), 2);

    let qa = merge_qa_items(
        &[
            vec![CommerceQaItem {
                id: "q1".into(),
                question: "纸张厚实吗？".into(),
                answer_count: 2,
                answers: vec!["挺厚的，不易折皱".into()],
                date: "".into(),
            }],
            vec![CommerceQaItem {
                id: "q1-2".into(),
                question: "纸张厚实吗？".into(),
                answer_count: 3,
                answers: vec!["挺厚的，不易折皱".into(), "特种艺术纸手感很好".into()],
                date: "2026-11-15".into(),
            }],
        ],
        20,
    );
    assert_eq!(qa.len(), 1);
    assert_eq!(qa[0].answer_count, 3);
    assert_eq!(qa[0].answers.len(), 2);
    assert_eq!(qa[0].date, "2026-11-15");
}

#[test]
fn append_canvas_commerce_assets_creates_gallery_and_prompt() {
    let conn = crate::db::open_in_memory().unwrap();
    let created = crate::canvases::create(
        &conn,
        "c-test-1",
        crate::canvases::CanvasCreateInput {
            title: "商品测试画布".into(),
            folder_id: None,
            graph_json: None,
        },
    )
    .unwrap();
    let canvas_id = created.id;
    let updated = append_canvas_commerce_assets(
        &conn,
        &canvas_id,
        vec![
            ("C:/tmp/m1.png".into(), "主图_01".into()),
            ("C:/tmp/m2.png".into(), "主图_02".into()),
        ],
        Some("测试商品主图".into()),
        true,
        Some("评价汇总正文".into()),
    )
    .unwrap();
    let graph: serde_json::Value = serde_json::from_str(&updated.graph_json).unwrap();
    let nodes = graph["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 2);
    assert_eq!(nodes[0]["type"], "uploadNode");
    assert_eq!(nodes[0]["data"]["label"], "测试商品主图");
    assert_eq!(nodes[0]["data"]["uploadImages"].as_array().unwrap().len(), 2);
    assert_eq!(nodes[1]["type"], "promptNode");
    assert_eq!(nodes[1]["data"]["text"], "评价汇总正文");
}
