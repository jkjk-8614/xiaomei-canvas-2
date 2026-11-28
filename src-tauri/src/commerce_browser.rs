use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::time::Duration;

use image::imageops::FilterType;
use image::{GenericImage, GenericImageView, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::webview::{NewWindowResponse, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

use crate::error::{AppError, AppResult};

const TAB_LABEL_PREFIX: &str = "commerce-tab-";
const MAX_FETCH_HTML_BYTES: usize = 512 * 1024;
const MAX_IMAGE_DOWNLOAD_BYTES: usize = 12 * 1024 * 1024;
const MAX_META_IMAGES: usize = 24;
const MAX_STITCH_WIDTH: u32 = 900;
const MAX_STITCH_HEIGHT: u32 = 6400;

/// 兼容淘宝/天猫/京东等站点的「先 window.open('') 或 about:blank 再赋值 location」产品跳转，
/// 仅在外部页面上下文中转发为原生 window.open(resolvedUrl, '_blank')，以便触发 Rust 侧 on_new_window 新建标签。
const NEW_WINDOW_COMPAT_SCRIPT: &str = r#"
(function () {
  if (window.__xmCommerceOpenCompat) return;
  window.__xmCommerceOpenCompat = true;
  var origOpen = window.open ? window.open.bind(window) : null;
  if (!origOpen) return;

  function resolveHttpUrl(raw) {
    if (typeof raw !== 'string') return '';
    var text = raw.trim();
    if (!text || /^about:blank$/i.test(text) || /^javascript:/i.test(text)) return '';
    try {
      var parsed = new URL(text, document.baseURI || window.location.href);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
    } catch (_) {}
    return '';
  }

  function createPendingWindow() {
    var redirected = false;
    function forward(next) {
      if (redirected) return;
      var target = resolveHttpUrl(String(next || ''));
      if (!target) return;
      redirected = true;
      try {
        origOpen(target, '_blank');
      } catch (_) {}
    }
    var loc = {
      assign: forward,
      replace: forward,
      reload: function () {},
      toString: function () { return 'about:blank'; }
    };
    Object.defineProperty(loc, 'href', {
      configurable: true,
      get: function () { return 'about:blank'; },
      set: forward
    });
    var stub = {
      closed: false,
      opener: window,
      focus: function () {},
      blur: function () {},
      close: function () { stub.closed = true; },
      postMessage: function () {}
    };
    Object.defineProperty(stub, 'location', {
      configurable: true,
      get: function () { return loc; },
      set: forward
    });
    return stub;
  }

  window.open = function (url, target, features) {
    var resolved = resolveHttpUrl(url);
    if (resolved) {
      return origOpen(resolved, target || '_blank', features);
    }
    if (url === undefined || url === null || String(url).trim() === '' || /^about:blank$/i.test(String(url).trim())) {
      return createPendingWindow();
    }
    return origOpen(url, target, features);
  };
})();
"#;

/// 纯只读商品页面 DOM 提取脚本，仅在主窗口显式触发时通过 WebView2 ExecuteScript 运行，
/// 不修改页面 DOM，不向外部页面暴露任何应用 IPC 能力。
#[cfg(windows)]
const EXTRACT_PRODUCT_DOM_SCRIPT: &str = r#"
(function () {
  function cleanText(s, limit) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    return limit && t.length > limit ? t.slice(0, limit) : t;
  }
  function absUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s || s.indexOf('data:') === 0 || /\.svg(\?|$)/i.test(s)) return '';
    if (s.indexOf('//') === 0) s = window.location.protocol + s;
    try {
      var u = new URL(s, document.baseURI || window.location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      // 还原淘宝/天猫/1688常见缩略图尺寸后缀为清晰原图
      return u.href
        .replace(/_\d+x\d+[^/?#]*(\.(?:jpg|jpeg|png|webp))(_\.webp)?$/i, '$1')
        .replace(/_\d+x\d+q\d+\.jpg_\.webp$/i, '')
        .replace(/_\d+x\d+\.jpg_\.webp$/i, '');
    } catch (_) {
      return '';
    }
  }
  function pushUnique(arr, val, max) {
    if (!val || arr.length >= max) return;
    if (arr.indexOf(val) === -1) arr.push(val);
  }
  function firstText(selectors, minLen, maxLen) {
    for (var i = 0; i < selectors.length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var t = cleanText(nodes[j].textContent, maxLen || 160);
        if (t.length >= (minLen || 2)) return t;
      }
    }
    return '';
  }

  var url = window.location.href;
  var itemId = '';
  try {
    var parsedLoc = new URL(url);
    itemId = parsedLoc.searchParams.get('id')
      || parsedLoc.searchParams.get('itemId')
      || parsedLoc.searchParams.get('skuId')
      || '';
    if (!itemId) {
      var idPatterns = [
        /\/offer\/(\d+)/i,
        /\/dp\/([A-Z0-9]{8,14})/i,
        /\/item\/(\d+)/i,
        /\/goods\/([a-zA-Z0-9_-]+)/i,
        /\/(\d{6,16})\.html/i
      ];
      for (var ip = 0; ip < idPatterns.length; ip++) {
        var im = parsedLoc.pathname.match(idPatterns[ip]);
        if (im && im[1]) { itemId = im[1]; break; }
      }
    }
  } catch (_) {}

  var category = '';
  var crumbSelectors = [
    '[class*="Breadcrumb"] a',
    '[class*="breadcrumb"] a',
    '[class*="crumb"] a',
    '.crumb a',
    'nav[aria-label*="面包屑"] a'
  ];
  for (var ci = 0; ci < crumbSelectors.length && !category; ci++) {
    var cNodes = document.querySelectorAll(crumbSelectors[ci]);
    var parts = [];
    for (var cj = 0; cj < cNodes.length; cj++) {
      var ct = cleanText(cNodes[cj].textContent, 32);
      if (ct && !/^(首页|淘宝|天猫|京东|1688|全部)$/i.test(ct)) pushUnique(parts, ct, 4);
    }
    if (parts.length > 0) category = parts.join(' / ');
  }
  if (!category) {
    var ldNodes = document.querySelectorAll('script[type="application/ld+json"]');
    for (var li = 0; li < ldNodes.length && !category; li++) {
      try {
        var parsedLd = JSON.parse(ldNodes[li].textContent || '{}');
        var list = Array.isArray(parsedLd) ? parsedLd : [parsedLd];
        for (var lj = 0; lj < list.length; lj++) {
          if (list[lj] && typeof list[lj].category === 'string' && list[lj].category.trim()) {
            category = cleanText(list[lj].category, 60);
            break;
          }
        }
      } catch (_) {}
    }
  }

  var metaTitle = '';
  var ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) metaTitle = cleanText(ogTitle.getAttribute('content'), 160);

  var title = firstText([
    'h1[class*="mainTitle"]',
    '[class*="ItemHeader--mainTitle"]',
    '[class*="MainTitle--"]',
    '.sku-name',
    '#productTitle',
    '.title-text',
    'h1'
  ], 4, 160) || metaTitle || cleanText(document.title.replace(/[-_—|]\s*(淘宝网|天猫|tmall|京东|1688|小红书).*$/i, ''), 160);

  // 价格提取（优先常见电商主价容器，再回退可视区首个 ¥/￥ 金额）
  var price = '';
  var priceSelectors = [
    '[class*="Price--priceText"]',
    '[class*="HighlightPrice"]',
    '[class*="priceText"]',
    '[class*="extraPrice"]',
    '.p-price .price',
    '.price-text',
    '#priceblock_ourprice',
    '.a-price .a-offscreen'
  ];
  for (var p = 0; p < priceSelectors.length && !price; p++) {
    var pNodes = document.querySelectorAll(priceSelectors[p]);
    for (var pj = 0; pj < pNodes.length; pj++) {
      var pt = cleanText(pNodes[pj].textContent, 40);
      var pm = pt.match(/(?:¥|￥|\$)?\s*(\d+(?:\.\d{1,2})?(?:\s*-\s*\d+(?:\.\d{1,2})?)?)/);
      if (pm && Number(pm[1].split('-')[0]) > 0) {
        price = pm[1].replace(/\s+/g, '');
        break;
      }
    }
  }
  var bodySample = cleanText((document.body && document.body.innerText) || '', 8000);
  if (!price) {
    var fallbackPrice = bodySample.match(/(?:券后|补贴后|到手价|优惠价|促销价|价格|¥|￥)\s*(?:¥|￥)?\s*(\d+(?:\.\d{1,2})?)/);
    if (fallbackPrice) price = fallbackPrice[1];
  }

  // 销量提取
  var sales = '';
  var salesMatch = bodySample.match(/(?:已售|月销|热销|总销|累计评价)\s*[\d.]+\s*[万wW千]?\+?/);
  if (salesMatch) sales = cleanText(salesMatch[0], 32);

  // SKU 规格与 SKU 图片提取
  var skus = [];
  var skuImages = [];
  var skuSelectors = [
    '[class*="valueItemText"]',
    '[class*="skuItem"] [class*="text"]',
    '[class*="Sku--valueItem"]',
    '[class*="sku-item"]',
    '#choose-attrs .item a',
    '[class*="prop-item"]'
  ];
  for (var s = 0; s < skuSelectors.length; s++) {
    var sNodes = document.querySelectorAll(skuSelectors[s]);
    for (var sj = 0; sj < sNodes.length; sj++) {
      var st = cleanText(sNodes[sj].textContent, 48);
      if (st && st.length >= 1 && st.length <= 48 && !/^(数量|尺码|颜色分类|立即购买|加入购物车|领券购买|客服|进店|收藏|切换大图模式)$/.test(st)) {
        pushUnique(skus, st, 40);
      }
    }
    if (skus.length >= 2) break;
  }
  var skuImgSelectors = [
    '[class*="valueItemImg"]',
    '[class*="valueItem"] img',
    '[class*="skuItem"] img',
    '[class*="Sku--"] img',
    '#choose-attrs img',
    '[class*="prop-item"] img'
  ];
  for (var si = 0; si < skuImgSelectors.length; si++) {
    var siNodes = document.querySelectorAll(skuImgSelectors[si]);
    for (var sij = 0; sij < siNodes.length; sij++) {
      var sImg = siNodes[sij];
      var sSrc = absUrl(sImg.getAttribute('data-src') || sImg.getAttribute('src') || '');
      if (sSrc) pushUnique(skuImages, sSrc, 24);
    }
  }

  // 主图提取
  var mainImages = [];
  var mainSelectors = [
    '[class*="PicGallery"] img',
    '[class*="thumbnails"] img',
    '[class*="thumbnail"] img',
    '[class*="mainPic"] img',
    '#spec-list img',
    '#spec-img',
    '#landingImage',
    '.img-list img'
  ];
  for (var mi = 0; mi < mainSelectors.length; mi++) {
    var mNodes = document.querySelectorAll(mainSelectors[mi]);
    for (var mj = 0; mj < mNodes.length; mj++) {
      var img = mNodes[mj];
      var src = absUrl(img.getAttribute('data-src') || img.getAttribute('src') || '');
      var w = img.naturalWidth || img.width || 0;
      var h = img.naturalHeight || img.height || 0;
      if (src && (w === 0 || (w >= 40 && h >= 40))) {
        pushUnique(mainImages, src, 12);
      }
    }
  }
  var ogImg = document.querySelector('meta[property="og:image"]');
  if (ogImg) pushUnique(mainImages, absUrl(ogImg.getAttribute('content')), 12);

  // 详情图提取
  var detailImages = [];
  var detailSelectors = [
    '[class*="descV8"] img',
    '[class*="Desc--"] img',
    '[class*="detail-desc"] img',
    '#J-detail-content img',
    '#description img',
    '[id*="detail"] img'
  ];
  for (var di = 0; di < detailSelectors.length; di++) {
    var dNodes = document.querySelectorAll(detailSelectors[di]);
    for (var dj = 0; dj < dNodes.length; dj++) {
      var dImg = dNodes[dj];
      var dSrc = absUrl(dImg.getAttribute('data-src') || dImg.getAttribute('data-ks-lazyload') || dImg.getAttribute('src') || '');
      var dw = dImg.naturalWidth || dImg.width || 0;
      var dh = dImg.naturalHeight || dImg.height || 0;
      if (dSrc && mainImages.indexOf(dSrc) === -1 && (dw === 0 || (dw >= 220 && dh >= 120))) {
        pushUnique(detailImages, dSrc, 20);
      }
    }
  }
  // 兜底：若页面尚未滚到详情区，收集页面内大尺寸商品图
  if (mainImages.length < 2 || detailImages.length === 0) {
    var allImgs = document.querySelectorAll('img');
    for (var ai = 0; ai < allImgs.length; ai++) {
      var aImg = allImgs[ai];
      var rect = aImg.getBoundingClientRect();
      var aw = aImg.naturalWidth || rect.width || 0;
      var ah = aImg.naturalHeight || rect.height || 0;
      if (aw < 260 || ah < 220) continue;
      var aSrc = absUrl(aImg.getAttribute('data-src') || aImg.getAttribute('src') || '');
      if (!aSrc) continue;
      if (mainImages.length < 6 && rect.top < 900) {
        pushUnique(mainImages, aSrc, 12);
      } else if (mainImages.indexOf(aSrc) === -1) {
        pushUnique(detailImages, aSrc, 20);
      }
    }
  }

  // 用户评价摘录
  var reviews = [];
  var reviewSelectors = [
    '[class*="Comment--content"]',
    '[class*="comment-content"]',
    '[class*="review-content"]',
    '[class*="RateContent"]',
    '[class*="tagItem"]'
  ];
  for (var ri = 0; ri < reviewSelectors.length; ri++) {
    var rNodes = document.querySelectorAll(reviewSelectors[ri]);
    for (var rj = 0; rj < rNodes.length; rj++) {
      var rt = cleanText(rNodes[rj].textContent, 160);
      if (rt.length >= 4) pushUnique(reviews, rt, 12);
    }
  }

  // 问大家摘录
  var qa = [];
  var qaSelectors = [
    '[class*="AskAll"] [class*="item"]',
    '[class*="ask-item"]',
    '[class*="Question"]'
  ];
  for (var qi = 0; qi < qaSelectors.length; qi++) {
    var qNodes = document.querySelectorAll(qaSelectors[qi]);
    for (var qj = 0; qj < qNodes.length; qj++) {
      var qt = cleanText(qNodes[qj].textContent, 120);
      if (qt.length >= 4) pushUnique(qa, qt, 10);
    }
  }

  // 商品视频链接
  var videos = [];
  var vNodes = document.querySelectorAll('video, video source');
  for (var vi = 0; vi < vNodes.length; vi++) {
    var vs = absUrl(vNodes[vi].getAttribute('src') || vNodes[vi].currentSrc || '');
    if (vs) pushUnique(videos, vs, 6);
  }

  // 参数摘录
  var params = [];
  var paramSelectors = [
    '[class*="Attrs--attr"]',
    '[class*="InfoItem"]',
    '.parameter2 li',
    '#productDetails_techSpec_section_1 tr'
  ];
  for (var pi = 0; pi < paramSelectors.length; pi++) {
    var prNodes = document.querySelectorAll(paramSelectors[pi]);
    for (var prj = 0; prj < prNodes.length; prj++) {
      var prt = cleanText(prNodes[prj].textContent, 80);
      if (prt.length >= 3) pushUnique(params, prt, 16);
    }
    if (params.length >= 4) break;
  }

  var descMeta = document.querySelector('meta[property="og:description"], meta[name="description"]');
  var description = descMeta ? cleanText(descMeta.getAttribute('content'), 300) : '';

  return {
    url: url,
    itemId: itemId,
    category: category,
    title: title,
    price: price,
    sales: sales,
    description: description,
    skus: skus,
    skuImages: skuImages,
    mainImages: mainImages,
    detailImages: detailImages,
    reviews: reviews,
    qa: qa,
    videos: videos,
    params: params
  };
})();
"#;

/// 专用深度采集脚本：用户评价正文采集（只读并滚动唤醒懒加载评价区）
#[cfg(windows)]
const COLLECT_REVIEWS_SCRIPT: &str = r#"
(function () {
  function cleanText(s, limit) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    return limit && t.length > limit ? t.slice(0, limit) : t;
  }
  function pushUnique(arr, val, max) {
    if (!val || arr.length >= max) return;
    if (arr.indexOf(val) === -1) arr.push(val);
  }
  // 尝试定位评价区并滚入视野（不触发跳转）
  var anchor = document.querySelector('[class*="Comments--"], [class*="Comment--"], #reviews, #comment, [id*="rate"]');
  if (anchor && typeof anchor.scrollIntoView === 'function') {
    try { anchor.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
  }
  var out = [];
  var selectors = [
    '[class*="Comment--content"]',
    '[class*="Comment--text"]',
    '[class*="comment-con"]',
    '[class*="comment-content"]',
    '[class*="review-content"]',
    '[class*="RateContent"]',
    '[class*="rate-fulltxt"]',
    '[class*="tagItem"]'
  ];
  for (var i = 0; i < selectors.length; i++) {
    var nodes = document.querySelectorAll(selectors[i]);
    for (var j = 0; j < nodes.length; j++) {
      var t = cleanText(nodes[j].textContent, 240);
      if (t.length >= 4 && !/^(全部评价|好评|中评|差评|追评|有图|默认排序)$/.test(t)) {
        pushUnique(out, t, 30);
      }
    }
  }
  return out;
})();
"#;

/// 专用深度采集脚本：问大家正文采集
#[cfg(windows)]
const COLLECT_QA_SCRIPT: &str = r#"
(function () {
  function cleanText(s, limit) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    return limit && t.length > limit ? t.slice(0, limit) : t;
  }
  function pushUnique(arr, val, max) {
    if (!val || arr.length >= max) return;
    if (arr.indexOf(val) === -1) arr.push(val);
  }
  var anchor = document.querySelector('[class*="AskAll"], [class*="ask-"], [class*="Question"], #askAnswer');
  if (anchor && typeof anchor.scrollIntoView === 'function') {
    try { anchor.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (_) {}
  }
  var out = [];
  var selectors = [
    '[class*="AskAll"] [class*="item"]',
    '[class*="AskAll"] [class*="question"]',
    '[class*="AskAll"] [class*="answer"]',
    '[class*="ask-item"]',
    '[class*="Question--"]',
    '[class*="question-item"]',
    '#askAnswer li'
  ];
  for (var i = 0; i < selectors.length; i++) {
    var nodes = document.querySelectorAll(selectors[i]);
    for (var j = 0; j < nodes.length; j++) {
      var t = cleanText(nodes[j].textContent, 200);
      if (t.length >= 4 && !/^(问大家|查看全部|我要提问|自己提问)$/.test(t)) {
        pushUnique(out, t, 24);
      }
    }
  }
  return out;
})();
"#;

#[derive(Clone, Copy, Deserialize)]
pub struct BrowserBounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl BrowserBounds {
    fn validate(self) -> AppResult<Self> {
        if [self.x, self.y, self.width, self.height]
            .iter()
            .any(|value| !value.is_finite() || !(0.0..=20_000.0).contains(value))
            || self.width == 0.0
            || self.height == 0.0
        {
            return Err(AppError::Invalid("商品页面显示区域无效".into()));
        }
        Ok(self)
    }

    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.width, self.height).into(),
        }
    }
}

fn tab_label(tab_id: &str) -> AppResult<String> {
    let trimmed = tab_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err(AppError::Invalid("商品标签标识无效".into()));
    }
    Ok(format!("{TAB_LABEL_PREFIX}{trimmed}"))
}

fn remote_page(url: &Url, development_url: Option<&Url>) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && !matches!(
            url.domain(),
            Some("tauri.localhost" | "asset.localhost" | "ipc.localhost")
        )
        && development_url.is_none_or(|development| url.origin() != development.origin())
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            !v4.is_private()
                && !v4.is_loopback()
                && !v4.is_link_local()
                && !v4.is_broadcast()
                && !v4.is_documentation()
                && !v4.is_unspecified()
                && !v4.is_multicast()
                && v4 != Ipv4Addr::new(100, 64, 0, 0)
                && !(v4.octets()[0] == 100 && (v4.octets()[1] & 0b1100_0000) == 64)
        }
        IpAddr::V6(v6) => {
            !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_multicast()
                && !v6.is_unique_local()
                && !v6.is_unicast_link_local()
                && v6 != Ipv6Addr::LOCALHOST
        }
    }
}

fn is_public_fetch_url(url: &Url, development_url: Option<&Url>) -> bool {
    if !remote_page(url, development_url) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
        return false;
    }
    if let Ok(ip) = host.trim_matches(|c| c == '[' || c == ']').parse::<IpAddr>() {
        return is_public_ip(ip);
    }
    true
}

fn browser_error(err: tauri::Error) -> AppError {
    AppError::State(format!("商品页面操作失败：{err}"))
}

fn hide_commerce_webviews(app: &AppHandle, keep_label: Option<&str>) {
    for (label, webview) in app.webviews() {
        if label.starts_with(TAB_LABEL_PREFIX) && keep_label != Some(label.as_str()) {
            let _ = webview.hide();
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadedPage {
    tab_id: String,
    url: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PageTitleEvent {
    tab_id: String,
    title: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NewTabRequest {
    source_tab_id: String,
    url: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommercePageMeta {
    pub url: String,
    pub title: String,
    pub description: String,
    pub images: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceProductSnapshot {
    pub url: String,
    pub item_id: String,
    pub category: String,
    pub title: String,
    pub price: String,
    pub sales: String,
    pub description: String,
    pub skus: Vec<String>,
    pub sku_images: Vec<String>,
    pub main_images: Vec<String>,
    pub detail_images: Vec<String>,
    pub reviews: Vec<String>,
    pub qa: Vec<String>,
    pub videos: Vec<String>,
    pub params: Vec<String>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FeedbackKind {
    Reviews,
    Qa,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommerceExportKind {
    Info,
    SkuList,
    Images,
    DetailLong,
    Video,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceExportInput {
    pub folder_name: String,
    pub kind: CommerceExportKind,
    pub prefix: Option<String>,
    pub urls: Option<Vec<String>>,
    pub text_content: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceExportResult {
    pub dir_path: String,
    pub files: Vec<String>,
    pub count: usize,
}

#[tauri::command]
pub async fn commerce_browser_open(
    app: AppHandle,
    tab_id: String,
    url: String,
    bounds: BrowserBounds,
    navigate_if_exists: Option<bool>,
) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    let development = app.config().build.dev_url.clone();
    let parsed_url = Url::parse(&url)
        .ok()
        .filter(|parsed| remote_page(parsed, development.as_ref()))
        .ok_or_else(|| AppError::Invalid("请输入有效的商品网页地址".into()))?;
    let bounds = bounds.validate()?;

    hide_commerce_webviews(&app, Some(&label));

    if let Some(page) = app.get_webview(&label) {
        page.set_bounds(bounds.rect()).map_err(browser_error)?;
        if navigate_if_exists.unwrap_or(false) && page.url().map_err(browser_error)? != parsed_url {
            page.navigate(parsed_url).map_err(browser_error)?;
        }
        return page.show().map_err(browser_error);
    }

    let window = app
        .get_window("main")
        .ok_or_else(|| AppError::State("无法打开商品工作区".into()))?;
    let profile = app
        .path()
        .app_local_data_dir()
        .map_err(browser_error)?
        .join("commerce-profile");

    let dev_for_nav = development.clone();
    let dev_for_new_window = development.clone();
    let app_for_new_window = app.clone();
    let tab_for_new_window = tab_id.clone();
    let tab_for_load = tab_id.clone();
    let tab_for_title = tab_id.clone();

    let builder = WebviewBuilder::new(label, WebviewUrl::External(parsed_url))
        .data_directory(profile)
        .initialization_script(NEW_WINDOW_COMPAT_SCRIPT)
        .on_navigation(move |next_url| remote_page(next_url, dev_for_nav.as_ref()))
        .on_new_window(move |target_url, _features| {
            if remote_page(&target_url, dev_for_new_window.as_ref()) {
                let _ = app_for_new_window.emit_to(
                    "main",
                    "commerce-page-new-tab",
                    NewTabRequest {
                        source_tab_id: tab_for_new_window.clone(),
                        url: target_url.to_string(),
                    },
                );
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |page, payload| {
            let _ = page.emit_to(
                "main",
                "commerce-page-url",
                LoadedPage {
                    tab_id: tab_for_load.clone(),
                    url: payload.url().to_string(),
                },
            );
        })
        .on_document_title_changed(move |page, title| {
            let clean = title.trim();
            if !clean.is_empty() {
                let _ = page.emit_to(
                    "main",
                    "commerce-page-title",
                    PageTitleEvent {
                        tab_id: tab_for_title.clone(),
                        title: clean.to_string(),
                    },
                );
            }
        });

    window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(browser_error)?;
    Ok(())
}

#[tauri::command]
pub fn commerce_browser_bounds(
    app: AppHandle,
    tab_id: Option<String>,
    bounds: Option<BrowserBounds>,
) -> AppResult<()> {
    let Some(bounds) = bounds else {
        hide_commerce_webviews(&app, None);
        return Ok(());
    };
    let Some(tab_id) = tab_id else {
        hide_commerce_webviews(&app, None);
        return Ok(());
    };
    let label = tab_label(&tab_id)?;
    hide_commerce_webviews(&app, Some(&label));
    let Some(page) = app.get_webview(&label) else {
        return Ok(());
    };
    page.set_bounds(bounds.validate()?.rect())
        .map_err(browser_error)?;
    page.show().map_err(browser_error)
}

#[tauri::command]
pub fn commerce_browser_close(app: AppHandle, tab_id: String) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    if let Some(page) = app.get_webview(&label) {
        page.close().map_err(browser_error)?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Navigation {
    Back,
    Forward,
    Reload,
}

#[tauri::command]
pub fn commerce_browser_navigate(
    app: AppHandle,
    tab_id: String,
    direction: Navigation,
) -> AppResult<()> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("请先打开商品网页".into()))?;
    match direction {
        Navigation::Back => page.eval("history.back()"),
        Navigation::Forward => page.eval("history.forward()"),
        Navigation::Reload => page.reload(),
    }
    .map_err(browser_error)
}

#[tauri::command]
pub fn commerce_browser_zoom(app: AppHandle, tab_id: String, zoom_percent: f64) -> AppResult<()> {
    if !zoom_percent.is_finite() || !(50.0..=200.0).contains(&zoom_percent) {
        return Err(AppError::Invalid("缩放比例需在 50% 至 200% 之间".into()));
    }
    let label = tab_label(&tab_id)?;
    if let Some(page) = app.get_webview(&label) {
        page.set_zoom(zoom_percent / 100.0).map_err(browser_error)?;
    }
    Ok(())
}

#[cfg(windows)]
async fn eval_webview_json(page: tauri::Webview, script: &'static str) -> AppResult<String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
    page.with_webview(move |platform| {
        let controller = platform.controller();
        let js = windows_core::HSTRING::from(script);
        let result = unsafe {
            controller.CoreWebView2().and_then(|core| {
                let handler =
                    webview2_com::ExecuteScriptCompletedHandler::create(Box::new(
                        move |err, res| {
                            let payload = err.map(|()| res).map_err(|e| e.to_string());
                            let _ = tx.send(payload);
                            Ok(())
                        },
                    ));
                core.ExecuteScript(&js, &handler)
            })
        };
        if let Err(err) = result {
            log::warn!("WebView2 ExecuteScript failed: {err}");
        }
    })
    .map_err(browser_error)?;

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(5))
            .map_err(|_| AppError::State("提取当前商品页面超时，请稍后重试".into()))?
            .map_err(|err| AppError::State(format!("读取商品页面数据失败：{err}")))
    })
    .await
    .map_err(|err| AppError::State(format!("商品页面提取任务中断：{err}")))?
}

/// 从已打开的商品标签子 Webview 实时提取结构化只读商品快照（商品ID、类目、标题、价格、销量、SKU、SKU图、主图、详情图、评价、问大家、视频）。
#[tauri::command]
pub async fn commerce_browser_snapshot(
    app: AppHandle,
    tab_id: String,
) -> AppResult<CommerceProductSnapshot> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let raw_json = eval_webview_json(page, EXTRACT_PRODUCT_DOM_SCRIPT).await?;
        let snapshot = parse_webview_snapshot(&raw_json)?;
        return Ok(snapshot);
    }

    #[cfg(not(windows))]
    {
        let current = page.url().map_err(browser_error)?.to_string();
        let meta = commerce_fetch_page_meta(app, current).await?;
        Ok(CommerceProductSnapshot {
            url: meta.url,
            title: meta.title,
            description: meta.description,
            main_images: meta.images,
            ..Default::default()
        })
    }
}

fn parse_string_array_json(raw_json: &str) -> AppResult<Vec<String>> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(Vec::new());
    }
    if let Ok(parsed) = serde_json::from_str::<Vec<String>>(trimmed) {
        return Ok(parsed);
    }
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<Vec<String>>(&inner) {
            return Ok(parsed);
        }
    }
    Err(AppError::State("用户反馈数据解析失败".into()))
}

/// 采集当前商品页的「用户评价」或「问大家」正文内容。
#[tauri::command]
pub async fn commerce_collect_feedback(
    app: AppHandle,
    tab_id: String,
    kind: FeedbackKind,
) -> AppResult<Vec<String>> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let script = match kind {
            FeedbackKind::Reviews => COLLECT_REVIEWS_SCRIPT,
            FeedbackKind::Qa => COLLECT_QA_SCRIPT,
        };
        let raw_json = eval_webview_json(page, script).await?;
        return parse_string_array_json(&raw_json);
    }

    #[cfg(not(windows))]
    {
        let _ = (page, kind);
        Ok(Vec::new())
    }
}

fn sanitize_export_folder(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == '.' || c == '_' || c.is_whitespace());
    if trimmed.is_empty() {
        return "未命名商品".into();
    }
    trimmed.chars().take(48).collect()
}

/// 将商品信息、SKU列表、主图、SKU图、详情图片、详情长图或视频安全导出到本地文件夹。
#[tauri::command]
pub async fn commerce_export_materials(
    app: AppHandle,
    input: CommerceExportInput,
) -> AppResult<CommerceExportResult> {
    let folder_name = sanitize_export_folder(&input.folder_name);
    let export_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(browser_error)?
        .join("outputs")
        .join("commerce_exports")
        .join(&folder_name);
    let development = app.config().build.dev_url.clone();

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommerceExportResult> {
        std::fs::create_dir_all(&export_dir)
            .map_err(|err| AppError::State(format!("创建商品导出目录失败：{err}")))?;

        let dir_path = export_dir.to_string_lossy().to_string();
        match input.kind {
            CommerceExportKind::Info | CommerceExportKind::SkuList => {
                let text = input.text_content.unwrap_or_default();
                if text.trim().is_empty() {
                    return Err(AppError::Invalid("当前暂无可导出的文本资料".into()));
                }
                let filename = match input.kind {
                    CommerceExportKind::Info => "商品信息.md",
                    CommerceExportKind::SkuList => "SKU规格列表.txt",
                    _ => "资料.txt",
                };
                let target = export_dir.join(filename);
                std::fs::write(&target, text.as_bytes())
                    .map_err(|err| AppError::State(format!("写入导出文件失败：{err}")))?;
                let file_str = target.to_string_lossy().to_string();
                Ok(CommerceExportResult {
                    dir_path,
                    files: vec![file_str],
                    count: 1,
                })
            }
            CommerceExportKind::Images | CommerceExportKind::DetailLong => {
                let raw_urls = input.urls.unwrap_or_default();
                let limit = if matches!(input.kind, CommerceExportKind::DetailLong) {
                    16
                } else {
                    30
                };
                let valid_urls: Vec<Url> = raw_urls
                    .into_iter()
                    .filter_map(|raw| Url::parse(raw.trim()).ok())
                    .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
                    .take(limit)
                    .collect();
                if valid_urls.is_empty() {
                    return Err(AppError::Invalid("当前暂无可下载的公开商品图片".into()));
                }

                let client = reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(12))
                    .redirect(reqwest::redirect::Policy::limited(5))
                    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
                    .build()
                    .map_err(|err| AppError::State(format!("初始化下载客户端失败：{err}")))?;

                let prefix = sanitize_export_folder(input.prefix.as_deref().unwrap_or("img"));
                let mut decoded = Vec::new();
                let mut saved = Vec::new();

                for (idx, url) in valid_urls.into_iter().enumerate() {
                    let Ok(resp) = client
                        .get(url)
                        .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                        .send()
                    else {
                        continue;
                    };
                    if !resp.status().is_success() || !is_public_fetch_url(resp.url(), None) {
                        continue;
                    }
                    let mut bytes = Vec::with_capacity(64 * 1024);
                    if resp
                        .take(MAX_IMAGE_DOWNLOAD_BYTES as u64)
                        .read_to_end(&mut bytes)
                        .is_err()
                        || bytes.is_empty()
                    {
                        continue;
                    }
                    let Ok(img) = image::load_from_memory(&bytes) else {
                        continue;
                    };
                    if matches!(input.kind, CommerceExportKind::DetailLong) {
                        decoded.push(img);
                    } else {
                        let path = export_dir.join(format!("{prefix}_{:02}.png", idx + 1));
                        img.save_with_format(&path, ImageFormat::Png)
                            .map_err(|err| AppError::State(format!("保存图片失败：{err}")))?;
                        saved.push(path.to_string_lossy().to_string());
                    }
                }

                if matches!(input.kind, CommerceExportKind::DetailLong) {
                    if decoded.is_empty() {
                        return Err(AppError::State("未能下载到可用的详情图用于拼接".into()));
                    }
                    let stitched = stitch_vertical_images(&decoded)?;
                    let path = export_dir.join("详情长图.png");
                    stitched
                        .save_with_format(&path, ImageFormat::Png)
                        .map_err(|err| AppError::State(format!("保存详情长图失败：{err}")))?;
                    let path_str = path.to_string_lossy().to_string();
                    return Ok(CommerceExportResult {
                        dir_path,
                        files: vec![path_str],
                        count: 1,
                    });
                }

                if saved.is_empty() {
                    return Err(AppError::State("未能下载到有效商品图片，请稍后重试".into()));
                }
                let count = saved.len();
                Ok(CommerceExportResult {
                    dir_path,
                    files: saved,
                    count,
                })
            }
            CommerceExportKind::Video => {
                let raw_urls = input.urls.unwrap_or_default();
                let valid_urls: Vec<Url> = raw_urls
                    .into_iter()
                    .filter_map(|raw| Url::parse(raw.trim()).ok())
                    .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
                    .take(4)
                    .collect();
                if valid_urls.is_empty() {
                    return Err(AppError::Invalid("当前商品页暂未检测到可下载视频".into()));
                }

                let client = reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(20))
                    .redirect(reqwest::redirect::Policy::limited(5))
                    .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
                    .build()
                    .map_err(|err| AppError::State(format!("初始化视频下载客户端失败：{err}")))?;

                const MAX_VIDEO_BYTES: u64 = 64 * 1024 * 1024;
                let mut saved = Vec::new();
                for (idx, url) in valid_urls.iter().enumerate() {
                    if let Ok(resp) = client.get(url.clone()).send() {
                        if resp.status().is_success() && is_public_fetch_url(resp.url(), None) {
                            let mut bytes = Vec::with_capacity(256 * 1024);
                            if resp.take(MAX_VIDEO_BYTES).read_to_end(&mut bytes).is_ok()
                                && bytes.len() > 1024
                            {
                                let path = export_dir.join(format!("商品视频_{:02}.mp4", idx + 1));
                                if std::fs::write(&path, &bytes).is_ok() {
                                    saved.push(path.to_string_lossy().to_string());
                                }
                            }
                        }
                    }
                }
                if saved.is_empty() {
                    let link_file = export_dir.join("商品视频链接.txt");
                    let body = valid_urls
                        .iter()
                        .map(|u| u.as_str())
                        .collect::<Vec<_>>()
                        .join("\n");
                    std::fs::write(&link_file, body.as_bytes())
                        .map_err(|err| AppError::State(format!("保存视频链接失败：{err}")))?;
                    saved.push(link_file.to_string_lossy().to_string());
                }
                let count = saved.len();
                Ok(CommerceExportResult {
                    dir_path,
                    files: saved,
                    count,
                })
            }
        }
    })
    .await
    .map_err(|err| AppError::State(format!("商品导出任务中断：{err}")))?
}

fn parse_webview_snapshot(raw_json: &str) -> AppResult<CommerceProductSnapshot> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(CommerceProductSnapshot::default());
    }
    if let Ok(parsed) = serde_json::from_str::<CommerceProductSnapshot>(trimmed) {
        return Ok(parsed);
    }
    // 兼容若被双层 JSON 字符串包裹的返回
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<CommerceProductSnapshot>(&inner) {
            return Ok(parsed);
        }
    }
    Err(AppError::State("商品页面数据结构解析失败".into()))
}

fn stitch_vertical_images(images: &[image::DynamicImage]) -> AppResult<RgbaImage> {
    if images.is_empty() {
        return Err(AppError::Invalid("没有可拼接的图片".into()));
    }
    let target_w = images
        .iter()
        .map(|img| img.width())
        .max()
        .unwrap_or(750)
        .clamp(320, MAX_STITCH_WIDTH);

    let mut resized: Vec<RgbaImage> = Vec::with_capacity(images.len());
    let mut total_h: u32 = 0;
    for img in images {
        let (w, h) = img.dimensions();
        if w == 0 || h == 0 {
            continue;
        }
        let scaled_h = (((h as f64) * (target_w as f64) / (w as f64)).round() as u32).max(1);
        if total_h.saturating_add(scaled_h) > MAX_STITCH_HEIGHT {
            let remaining = MAX_STITCH_HEIGHT.saturating_sub(total_h);
            if remaining >= 120 {
                let full = img.resize_exact(target_w, scaled_h, FilterType::Triangle).to_rgba8();
                let cropped = image::imageops::crop_imm(&full, 0, 0, target_w, remaining).to_image();
                total_h += remaining;
                resized.push(cropped);
            }
            break;
        }
        resized.push(img.resize_exact(target_w, scaled_h, FilterType::Triangle).to_rgba8());
        total_h += scaled_h;
    }

    if resized.is_empty() || total_h == 0 {
        return Err(AppError::Invalid("未能解析有效商品图片".into()));
    }

    let mut canvas = RgbaImage::new(target_w, total_h);
    let mut y = 0u32;
    for part in resized {
        let ph = part.height();
        canvas
            .copy_from(&part, 0, y)
            .map_err(|err| AppError::State(format!("拼接详情长图失败：{err}")))?;
        y += ph;
    }
    Ok(canvas)
}

/// 将商品主图或详情图 URL 安全下载到本地缓存目录；当 `stitch_long == true` 时自动纵向拼成一张详情页长图 PNG，
/// 返回可直接交给多模态对话或画布节点使用的本地文件路径列表。
#[tauri::command]
pub async fn commerce_prepare_reference_images(
    app: AppHandle,
    urls: Vec<String>,
    stitch_long: Option<bool>,
) -> AppResult<Vec<String>> {
    let stitch = stitch_long.unwrap_or(false);
    let max_count = if stitch { 8 } else { 4 };
    let development = app.config().build.dev_url.clone();
    let valid_urls: Vec<Url> = urls
        .into_iter()
        .filter_map(|raw| Url::parse(raw.trim()).ok())
        .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
        .take(max_count)
        .collect();

    if valid_urls.is_empty() {
        return Err(AppError::Invalid("当前商品页暂无可下载的公开图片链接".into()));
    }

    let cache_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(browser_error)?
        .join("outputs")
        .join("commerce_cache");

    tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<String>> {
        std::fs::create_dir_all(&cache_dir)
            .map_err(|err| AppError::State(format!("创建商品图片缓存目录失败：{err}")))?;

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::limited(5))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
            .build()
            .map_err(|err| AppError::State(format!("初始化图片下载客户端失败：{err}")))?;

        let mut decoded_images = Vec::new();
        let mut saved_paths = Vec::new();

        for target in valid_urls {
            let Ok(response) = client
                .get(target.clone())
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                .send()
            else {
                continue;
            };
            if !response.status().is_success() || !is_public_fetch_url(response.url(), None) {
                continue;
            }
            let mut bytes = Vec::with_capacity(64 * 1024);
            if response
                .take(MAX_IMAGE_DOWNLOAD_BYTES as u64)
                .read_to_end(&mut bytes)
                .is_err()
                || bytes.is_empty()
            {
                continue;
            }
            let Ok(img) = image::load_from_memory(&bytes) else {
                continue;
            };
            if stitch {
                decoded_images.push(img);
            } else {
                let mut hasher = Sha256::new();
                hasher.update(target.as_str().as_bytes());
                let digest = format!("{:x}", hasher.finalize());
                let file_path = cache_dir.join(format!("main_{}.png", &digest[..16]));
                img.save_with_format(&file_path, ImageFormat::Png)
                    .map_err(|err| AppError::State(format!("保存商品图片失败：{err}")))?;
                saved_paths.push(file_path.to_string_lossy().to_string());
            }
        }

        if stitch {
            if decoded_images.is_empty() {
                return Err(AppError::State("未能下载到可用的详情图，请尝试手动导入或粘贴截图".into()));
            }
            let stitched = stitch_vertical_images(&decoded_images)?;
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let file_path = cache_dir.join(format!("detail_long_{stamp}.png"));
            stitched
                .save_with_format(&file_path, ImageFormat::Png)
                .map_err(|err| AppError::State(format!("保存详情页长图失败：{err}")))?;
            return Ok(vec![file_path.to_string_lossy().to_string()]);
        }

        if saved_paths.is_empty() {
            return Err(AppError::State("未能下载到可用的商品主图，请尝试手动导入或粘贴截图".into()));
        }
        Ok(saved_paths)
    })
    .await
    .map_err(|err| AppError::State(format!("商品图片下载任务中断：{err}")))?
}

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn extract_tag_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let needle = attr_name.as_bytes();
    let mut i = 0;
    while i + needle.len() < bytes.len() {
        if &bytes[i..i + needle.len()] == needle {
            let before_ok = i == 0 || bytes[i - 1].is_ascii_whitespace();
            let mut j = i + needle.len();
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if before_ok && j < bytes.len() && bytes[j] == b'=' {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j >= tag.len() {
                    return None;
                }
                let quote = bytes[j];
                if quote == b'"' || quote == b'\'' {
                    let start = j + 1;
                    if let Some(rel_end) = tag[start..].find(quote as char) {
                        return Some(decode_html_entities(&tag[start..start + rel_end]));
                    }
                } else {
                    let start = j;
                    let end = tag[start..]
                        .find(|c: char| c.is_ascii_whitespace() || c == '>')
                        .map_or(tag.len(), |rel| start + rel);
                    return Some(decode_html_entities(&tag[start..end]));
                }
            }
        }
        i += 1;
    }
    None
}

fn extract_title_tag(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start_tag = lower.find("<title")?;
    let content_start = lower[start_tag..].find('>')? + start_tag + 1;
    let content_end = lower[content_start..].find("</title>")? + content_start;
    let raw = html.get(content_start..content_end)?;
    let decoded = decode_html_entities(raw);
    (!decoded.is_empty()).then_some(decoded)
}

fn push_unique_image(base: &Url, raw: &str, out: &mut Vec<String>) {
    if out.len() >= MAX_META_IMAGES {
        return;
    }
    let cleaned = raw.trim();
    if cleaned.is_empty()
        || cleaned.starts_with("data:")
        || cleaned.to_ascii_lowercase().ends_with(".svg")
    {
        return;
    }
    let resolved = if cleaned.starts_with("//") {
        Url::parse(&format!("{}:{cleaned}", base.scheme())).ok()
    } else {
        base.join(cleaned).ok()
    };
    let Some(url) = resolved else {
        return;
    };
    if !matches!(url.scheme(), "http" | "https") {
        return;
    }
    let href = url.to_string();
    if !out.contains(&href) {
        out.push(href);
    }
}

fn extract_page_meta(base_url: &Url, html: &str) -> CommercePageMeta {
    let mut og_title = None;
    let mut og_desc = None;
    let mut meta_desc = None;
    let mut images = Vec::new();

    let mut rest = html;
    while let Some(open) = rest.find('<') {
        rest = &rest[open + 1..];
        let Some(close) = rest.find('>') else {
            break;
        };
        let tag = &rest[..close];
        rest = &rest[close + 1..];

        let trimmed = tag.trim_start();
        let lower_prefix = trimmed.get(..5).unwrap_or(trimmed).to_ascii_lowercase();
        if lower_prefix.starts_with("meta")
            && trimmed
                .as_bytes()
                .get(4)
                .is_some_and(u8::is_ascii_whitespace)
        {
            let key = extract_tag_attr(trimmed, "property")
                .or_else(|| extract_tag_attr(trimmed, "name"))
                .unwrap_or_default()
                .to_ascii_lowercase();
            let content = extract_tag_attr(trimmed, "content").unwrap_or_default();
            if content.is_empty() {
                continue;
            }
            match key.as_str() {
                "og:title" | "twitter:title" if og_title.is_none() => og_title = Some(content),
                "og:description" | "twitter:description" if og_desc.is_none() => {
                    og_desc = Some(content)
                }
                "description" if meta_desc.is_none() => meta_desc = Some(content),
                "og:image" | "twitter:image" => push_unique_image(base_url, &content, &mut images),
                _ => {}
            }
        } else if lower_prefix.starts_with("img")
            && trimmed
                .as_bytes()
                .get(3)
                .is_some_and(u8::is_ascii_whitespace)
            && images.len() < MAX_META_IMAGES
        {
            for attr in ["data-src", "data-ks-lazyload", "src"] {
                if let Some(src) = extract_tag_attr(trimmed, attr) {
                    if !src.is_empty() {
                        push_unique_image(base_url, &src, &mut images);
                        break;
                    }
                }
            }
        }
    }

    let title = og_title
        .or_else(|| extract_title_tag(html))
        .unwrap_or_default();
    let description = og_desc.or(meta_desc).unwrap_or_default();

    CommercePageMeta {
        url: base_url.to_string(),
        title,
        description,
        images,
    }
}

#[tauri::command]
pub async fn commerce_fetch_page_meta(app: AppHandle, url: String) -> AppResult<CommercePageMeta> {
    let development = app.config().build.dev_url.clone();
    let parsed_url = Url::parse(&url)
        .ok()
        .filter(|parsed| is_public_fetch_url(parsed, development.as_ref()))
        .ok_or_else(|| AppError::Invalid("仅支持提取公网 HTTP/HTTPS 商品网页信息".into()))?;

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommercePageMeta> {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::limited(5))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
            .build()
            .map_err(|err| AppError::State(format!("初始化网页提取客户端失败：{err}")))?;

        let response = client
            .get(parsed_url.clone())
            .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
            .header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
            .send()
            .map_err(|err| AppError::State(format!("拉取商品网页失败：{err}")))?;

        let final_url = response.url().clone();
        if !is_public_fetch_url(&final_url, None) {
            return Err(AppError::Invalid("目标跳转地址不允许访问".into()));
        }

        let mut buf = Vec::with_capacity(64 * 1024);
        response
            .take(MAX_FETCH_HTML_BYTES as u64)
            .read_to_end(&mut buf)
            .map_err(|err| AppError::State(format!("读取商品网页内容失败：{err}")))?;

        let html = String::from_utf8_lossy(&buf);
        Ok(extract_page_meta(&final_url, &html))
    })
    .await
    .map_err(|err| AppError::State(format!("网页提取任务中断：{err}")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;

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
        let base = Url::parse("https://item.taobao.com/item.htm?id=42").unwrap();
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
                "https://item.taobao.com/assets/detail2.png",
            ]
        );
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
    fn parse_string_array_json_handles_plain_and_wrapped() {
        let items = parse_string_array_json(r#"["包装很好","物流很快"]"#).unwrap();
        assert_eq!(items, vec!["包装很好", "物流很快"]);
        let wrapped = serde_json::to_string(r#"["便携装适合外出吗？"]"#).unwrap();
        let items2 = parse_string_array_json(&wrapped).unwrap();
        assert_eq!(items2, vec!["便携装适合外出吗？"]);
    }

    #[test]
    fn stitch_vertical_images_combines_heights_with_width_cap() {
        let img1 = DynamicImage::ImageRgba8(RgbaImage::new(400, 200));
        let img2 = DynamicImage::ImageRgba8(RgbaImage::new(800, 400));
        let out = stitch_vertical_images(&[img1, img2]).unwrap();
        assert_eq!(out.width(), 800);
        assert_eq!(out.height(), 800);
    }
}
