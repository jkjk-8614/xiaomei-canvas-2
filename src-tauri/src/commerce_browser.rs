use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use image::imageops::FilterType;
use image::{GenericImage, GenericImageView, ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Rect, Url, WebviewUrl};

use crate::canvases::CanvasProject;
use crate::commands::{append_canvas_commerce_assets, lock, AppState};
use crate::error::{AppError, AppResult};

pub(crate) mod profile;

const TAB_LABEL_PREFIX: &str = "commerce-tab-";
const MAX_FETCH_HTML_BYTES: usize = 512 * 1024;
const MAX_IMAGE_DOWNLOAD_BYTES: usize = 16 * 1024 * 1024;
const MAX_META_IMAGES: usize = 24;
const MAX_STITCH_WIDTH_HD: u32 = 1440;
const MAX_STITCH_HEIGHT_HD: u32 = 48_000;
const MAX_STITCH_WIDTH_AI: u32 = 1080;
const MAX_STITCH_HEIGHT_AI: u32 = 16_000;

#[cfg(windows)]
const JD_FEEDBACK_SCRIPT: &str = include_str!("commerce_jd_feedback.js");

#[cfg(windows)]
const FEEDBACK_COLLECT_SCRIPT: &str = include_str!("commerce_feedback_collect.js");

#[cfg(windows)]
const TAOBAO_IMAGES_SCRIPT: &str = include_str!("commerce_taobao_images.js");

#[cfg(windows)]
const OPEN_JD_DETAILS_SCRIPT: &str = r#"
(() => {
  if (!/^(item\.jd\.com|item\.yiyaojd\.com)$/.test(location.hostname)) return false;
  const tabs = document.querySelectorAll('.left-tabs-nav .item, [role="tab"]');
  const details = [...tabs].find(tab => tab.getClientRects().length && tab.innerText.trim() === '商品详情');
  if (!details) return false;
  details.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
  details.click();
  return true;
})();
"#;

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
const EXTRACT_PRODUCT_DOM_SCRIPT: &str = concat!(
    "(function () {\nconst collectJdFeedback = ",
    include_str!("commerce_jd_feedback.js"),
    ";\nconst commerceCollector = ",
    include_str!("commerce_feedback_collect.js"),
    ";\nconst taobaoImageReader = ",
    include_str!("commerce_taobao_images.js"),
    ";\n",
    r#"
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
  function rendered(el) {
    return el.getClientRects().length > 0 && window.getComputedStyle(el).visibility === 'visible';
  }
  function nodeText(el, limit) {
    return cleanText(isJd ? (rendered(el) ? el.innerText : '') : el.textContent, limit);
  }
  function jdImageSource(img) {
    if (!rendered(img)) return '';
    return absUrl(img.getAttribute('data-src')) || absUrl(img.getAttribute('data-lazyload'))
      || absUrl(img.currentSrc) || absUrl(img.getAttribute('src'));
  }
  function jdImageKey(src) {
    var path = src.match(/^https?:\/\/[^/]+\.360buyimg\.com\/(?:[^?#]*?\/)?(?:s\d+x\d+_)?(jfs\/[^?!#]+)/i);
    return path ? path[1] : src;
  }
  function hasProductImage(images, src) {
    if (!isJd) return images.indexOf(src) !== -1;
    var key = jdImageKey(src);
    return images.some(function (image) { return jdImageKey(image) === key; });
  }
  function pushProductImage(images, src, max) {
    if (src && images.length < max && !hasProductImage(images, src)) images.push(src);
  }
  function firstText(selectors, minLen, maxLen) {
    for (var i = 0; i < selectors.length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < nodes.length; j++) {
        var t = nodeText(nodes[j], maxLen || 160);
        if (t.length >= (minLen || 2)) return t;
      }
    }
    return '';
  }

  var url = window.location.href;
  var itemId = '';
  var isJd = false;
  try {
    var parsedLoc = new URL(url);
    isJd = parsedLoc.hostname === 'item.jd.com' || parsedLoc.hostname === 'item.yiyaojd.com';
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

  var title = isJd ? firstText(['.sku-title-name', '.sku-name'], 4, 160)
    : firstText([
      'h1[class*="mainTitle"]',
      '[class*="ItemHeader--mainTitle"]',
      '[class*="MainTitle--"]',
      '.sku-name',
      '#productTitle',
      '.title-text',
      'h1'
    ], 4, 160) || metaTitle || cleanText(document.title.replace(/[-_—|]\s*(淘宝网|天猫|tmall|京东|1688|小红书).*$/i, ''), 160);
  if (isJd && !title) {
    var jdTitle = (metaTitle || document.title).match(/^(.+?)(?:\s*【[^】]*(?:报价|评测|价格)[^】]*】)?\s*[-_—|]\s*京东\s*$/);
    if (jdTitle) title = cleanText(jdTitle[1], 160);
  }

  // 价格提取（优先常见电商主价容器，再回退可视区首个 ¥/￥ 金额）
  var price = '';
  var priceSelectors = isJd ? ['.product-price--value', '#summary-price .p-price .price', '.p-price .price'] : [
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
      var pt = nodeText(pNodes[pj], 40);
      var pm = isJd
        ? pt.match(/^(?:¥|￥)?\s*(\d+(?:\.\d{1,2})?(?:\s*-\s*\d+(?:\.\d{1,2})?)?)$/)
        : pt.match(/(?:¥|￥|\$)?\s*(\d+(?:\.\d{1,2})?(?:\s*-\s*\d+(?:\.\d{1,2})?)?)/);
      if (pm && Number(pm[1].split('-')[0]) > 0) {
        price = pm[1].replace(/\s+/g, '');
        break;
      }
    }
  }
  var bodySample = isJd ? firstText(['.sku-title', '.product-price-panel'], 1, 500)
    : cleanText((document.body && document.body.innerText) || '', 8000);
  if (!price && !isJd) {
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
  var skuSelectors = isJd ? [
    '.specification-item-sku-text, .specification-item-card-text',
    '#choose-attrs .item a',
  ] : [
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
      var st = nodeText(sNodes[sj], 48);
      if (st && st.length >= 1 && st.length <= 48 && !/^(数量|尺码|颜色分类|立即购买|加入购物车|领券购买|客服|进店|收藏|切换大图模式)$/.test(st)) {
        pushUnique(skus, st, 40);
      }
    }
    if (skus.length >= 2) break;
  }
  var skuImgSelectors = isJd ? [
    'img.specification-item-sku-image, img.specification-item-card-image',
    '#choose-attrs img',
  ] : [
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
      var sSrc = isJd ? jdImageSource(sImg) : absUrl(sImg.getAttribute('data-src') || sImg.getAttribute('src') || '');
      pushProductImage(skuImages, sSrc, 24);
    }
  }

  // 主图提取
  var taobaoImages = taobaoImageReader.isProductPage ? taobaoImageReader.read() : null;
  var mainImages = taobaoImages?.mainImages ?? [];
  var mainSelectors = isJd ? [
    '#spec-n1 .image-area img, #spec-n1 img.main-img, #spec-img',
    '[class*="_gallery_"] .thumbnails .item > img.image, #spec-list img',
  ] : [
    '[class*="PicGallery"] img',
    '[class*="thumbnails"] img',
    '[class*="thumbnail"] img',
    '[class*="mainPic"] img',
    '#spec-list img',
    '#spec-img',
    '#landingImage',
    '.img-list img'
  ];
  for (var mi = 0; !taobaoImages && mi < mainSelectors.length; mi++) {
    var mNodes = document.querySelectorAll(mainSelectors[mi]);
    for (var mj = 0; mj < mNodes.length; mj++) {
      var img = mNodes[mj];
      var src = isJd ? jdImageSource(img) : absUrl(img.getAttribute('data-src') || img.getAttribute('src') || '');
      var w = (isJd && img.width) || img.naturalWidth || img.width || 0;
      var h = (isJd && img.height) || img.naturalHeight || img.height || 0;
      if (src && (w === 0 || (w >= 40 && h >= 40))) {
        pushProductImage(mainImages, src, 12);
      }
    }
  }
  var ogImg = document.querySelector('meta[property="og:image"]');
  if (!taobaoImages && ogImg && (!isJd || mainImages.length === 0)) pushProductImage(mainImages, absUrl(ogImg.getAttribute('content')), 12);

  // 详情图提取
  var detailImages = taobaoImages?.detailImages ?? [];
  var detailSelectors = isJd ? [
    ':is(#detail-top, #detail-main, #detail-footer, #J-detail-content, #description) :is(img, .ssd-module), #detail .ssd-module, #detail .ssd-module img',
  ] : [
    '[class*="descV8"] img',
    '[class*="Desc--"] img',
    '[class*="detail-desc"] img',
    '#J-detail-content img',
    '#description img',
    '[id*="detail"] img'
  ];
  for (var di = 0; !taobaoImages && di < detailSelectors.length; di++) {
    var dNodes = document.querySelectorAll(detailSelectors[di]);
    for (var dj = 0; dj < dNodes.length; dj++) {
      var dImg = dNodes[dj];
      if (isJd && dImg.tagName !== 'IMG') {
        if (!rendered(dImg)) continue;
        var moduleRect = dImg.getBoundingClientRect();
        if (moduleRect.width < 220 || moduleRect.height < 120) continue;
        var backgrounds = window.getComputedStyle(dImg).backgroundImage.matchAll(/url\("([^"]+)"\)/g);
        for (var background of backgrounds) {
          var backgroundSrc = absUrl(background[1]);
          if (!hasProductImage(mainImages, backgroundSrc)) pushProductImage(detailImages, backgroundSrc, 60);
        }
        continue;
      }
      var dSrc = isJd ? jdImageSource(dImg) : absUrl(dImg.getAttribute('data-src') || dImg.getAttribute('data-ks-lazyload') || dImg.getAttribute('data-lazyload') || dImg.getAttribute('data-original') || dImg.currentSrc || dImg.getAttribute('src') || '');
      var dw = (isJd && dImg.width) || dImg.naturalWidth || dImg.width || 0;
      var dh = (isJd && dImg.height) || dImg.naturalHeight || dImg.height || 0;
      if (dSrc && !hasProductImage(mainImages, dSrc) && (dw === 0 || (dw >= 200 && dh >= 100))) {
        pushProductImage(detailImages, dSrc, 60);
      }
    }
  }
  // 兜底：若页面尚未滚到详情区，收集页面内大尺寸商品图
  if (!taobaoImages && !isJd && (mainImages.length < 2 || detailImages.length === 0)) {
    var allImgs = document.querySelectorAll('img');
    for (var ai = 0; ai < allImgs.length; ai++) {
      var aImg = allImgs[ai];
      var rect = aImg.getBoundingClientRect();
      var aw = aImg.naturalWidth || rect.width || 0;
      var ah = aImg.naturalHeight || rect.height || 0;
      if (aw < 260 || ah < 220) continue;
      var aSrc = absUrl(aImg.getAttribute('data-src') || aImg.currentSrc || aImg.getAttribute('src') || '');
      if (!aSrc) continue;
      if (mainImages.length < 6 && rect.top < 900) {
        pushUnique(mainImages, aSrc, 12);
      } else if (mainImages.indexOf(aSrc) === -1) {
        pushUnique(detailImages, aSrc, 60);
      }
    }
  }

  // 用户评价与问大家（首屏结构化只读摘录 + 总数提示）
  var reviewStage = isJd
    ? collectJdFeedback('reviews', 'read', 16)
    : commerceCollector.collectFeedback('reviews', 'read', 16);
  var qaStage = isJd
    ? collectJdFeedback('qa', 'read', 12)
    : commerceCollector.collectFeedback('qa', 'read', 12);
  var reviews = Array.isArray(reviewStage && reviewStage.items) ? reviewStage.items : [];
  var reviewItems = Array.isArray(reviewStage && reviewStage.reviews) ? reviewStage.reviews : [];
  var reviewTotalHint = typeof (reviewStage && reviewStage.totalHint) === 'number' ? reviewStage.totalHint : null;
  var reviewTotalLabel = '';
  if (isJd) {
    var pageText = document.body?.innerText || '';
    var total = pageText.match(/累计评价\s*[（(]?\s*(\d[\d,.]*(?:\s*[万千亿])?\s*[+＋]?)/)
      || pageText.match(/买家评价\s*[（(]\s*(\d[\d,.]*(?:\s*[万千亿])?\s*[+＋]?)/);
    if (total) reviewTotalLabel = total[1].replace(/\s/g, '');
  }
  var qa = Array.isArray(qaStage && qaStage.items) ? qaStage.items : [];
  var qaItems = Array.isArray(qaStage && qaStage.qa) ? qaStage.qa : [];
  var qaTotalHint = typeof (qaStage && qaStage.totalHint) === 'number' ? qaStage.totalHint : null;

  // 商品视频链接
  var videos = [];
  var vNodes = document.querySelectorAll(isJd
    ? '[class*="_gallery_"] video, [class*="_gallery_"] video source, #tx-video video, #tx-video video source'
    : 'video, video source');
  for (var vi = 0; vi < vNodes.length; vi++) {
    var vs = absUrl(vNodes[vi].getAttribute('src') || vNodes[vi].currentSrc || '');
    if (vs) pushUnique(videos, vs, 6);
  }

  // 参数摘录
  var params = [];
  var paramSelectors = isJd ? ['#spec-n1 .attribute .list .item', '.parameter2 li'] : [
    '[class*="Attrs--attr"]',
    '[class*="InfoItem"]',
    '.parameter2 li',
    '#productDetails_techSpec_section_1 tr'
  ];
  for (var pi = 0; pi < paramSelectors.length; pi++) {
    var prNodes = document.querySelectorAll(paramSelectors[pi]);
    for (var prj = 0; prj < prNodes.length; prj++) {
      var prt = nodeText(prNodes[prj], 80);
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
    reviewItems: reviewItems,
    reviewTotalHint: reviewTotalHint,
    reviewTotalLabel: reviewTotalLabel,
    qa: qa,
    qaItems: qaItems,
    qaTotalHint: qaTotalHint,
    videos: videos,
    params: params
  };
})();
"#,
);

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
    finished: bool,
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
pub struct CommerceReviewItem {
    pub id: String,
    pub author: String,
    pub vip_tag: String,
    pub date: String,
    pub sku: String,
    pub rating: String,
    pub content: String,
    pub append_content: String,
    pub merchant_reply: String,
    pub images: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceQaItem {
    pub id: String,
    pub question: String,
    pub answer_count: u32,
    pub answers: Vec<String>,
    pub date: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceFeedbackCollection {
    pub kind: String,
    pub total_hint: Option<u32>,
    pub stopped: bool,
    pub lines: Vec<String>,
    pub reviews: Vec<CommerceReviewItem>,
    pub qa: Vec<CommerceQaItem>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceCollectProgressEvent {
    pub tab_id: String,
    pub kind: String,
    pub collected: usize,
    pub total_hint: Option<u32>,
    pub round: usize,
    pub max_rounds: usize,
    pub done: bool,
    pub stopped: bool,
    pub message: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct CommerceDetailCollectResult {
    pub images: Vec<String>,
    pub stopped: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceDetailLongPreview {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub image_count: usize,
    pub scaled: bool,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceSendToCanvasInput {
    pub canvas_id: String,
    pub title: String,
    pub image_urls: Vec<String>,
    pub local_image_paths: Option<Vec<String>>,
    pub stitch_long: Option<bool>,
    pub group_as_gallery: Option<bool>,
    pub prompt_text: Option<String>,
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
    pub review_items: Vec<CommerceReviewItem>,
    pub review_total_hint: Option<u32>,
    pub review_total_label: String,
    pub qa: Vec<String>,
    pub qa_items: Vec<CommerceQaItem>,
    pub qa_total_hint: Option<u32>,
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
    Feedback,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommerceExportInput {
    pub folder_name: String,
    pub kind: CommerceExportKind,
    pub prefix: Option<String>,
    pub urls: Option<Vec<String>>,
    pub text_content: Option<String>,
    pub file_ext: Option<String>,
    pub utf8_bom: Option<bool>,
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
    let profile = profile::directory(&app)?;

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
                    finished: matches!(payload.event(), PageLoadEvent::Finished),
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

    let page = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(browser_error)?;
    #[cfg(windows)]
    profile::install_shortcuts(&page);
    #[cfg(not(windows))]
    let _ = page;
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
async fn eval_webview_json(page: tauri::Webview, script: &str) -> AppResult<String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<String, String>>();
    let js = windows_core::HSTRING::from(script);
    page.with_webview(move |platform| {
        let controller = platform.controller();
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
    load_jd_details: Option<bool>,
) -> AppResult<CommerceProductSnapshot> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let raw_json = eval_webview_json(page.clone(), EXTRACT_PRODUCT_DOM_SCRIPT).await?;
        let mut snapshot = parse_webview_snapshot(&raw_json)?;
        if load_jd_details.unwrap_or(false)
            && snapshot.detail_images.is_empty()
            && !snapshot.item_id.is_empty()
            && eval_webview_json(page.clone(), OPEN_JD_DETAILS_SCRIPT).await? == "true"
        {
            for delay in [350, 650, 1000] {
                async_delay_ms(delay).await;
                let raw = eval_webview_json(page.clone(), EXTRACT_PRODUCT_DOM_SCRIPT).await?;
                let loaded = parse_webview_snapshot(&raw)?;
                if loaded.item_id != snapshot.item_id {
                    break;
                }
                if !loaded.detail_images.is_empty() {
                    snapshot.detail_images = loaded.detail_images;
                    break;
                }
            }
        }
        return Ok(snapshot);
    }

    #[cfg(not(windows))]
    {
        let _ = load_jd_details;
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

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
struct FeedbackStagePayload {
    clicked: bool,
    total_hint: Option<u32>,
    items: Vec<String>,
    reviews: Vec<CommerceReviewItem>,
    qa: Vec<CommerceQaItem>,
}

#[cfg(windows)]
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct DetailStepPayload {
    images: Vec<String>,
    scroll_y: f64,
    at_bottom: bool,
    initial_y: f64,
}

fn parse_feedback_stage_json(raw_json: &str) -> AppResult<FeedbackStagePayload> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(FeedbackStagePayload::default());
    }
    if let Ok(stage) = serde_json::from_str::<FeedbackStagePayload>(trimmed) {
        return Ok(stage);
    }
    if let Ok(items) = serde_json::from_str::<Vec<String>>(trimmed) {
        return Ok(FeedbackStagePayload {
            clicked: false,
            items,
            ..Default::default()
        });
    }
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(stage) = serde_json::from_str::<FeedbackStagePayload>(&inner) {
            return Ok(stage);
        }
        if let Ok(items) = serde_json::from_str::<Vec<String>>(&inner) {
            return Ok(FeedbackStagePayload {
                clicked: false,
                items,
                ..Default::default()
            });
        }
    }
    Err(AppError::State("用户反馈数据解析失败".into()))
}

#[cfg(windows)]
fn parse_detail_step_json(raw_json: &str) -> AppResult<DetailStepPayload> {
    let trimmed = raw_json.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(DetailStepPayload::default());
    }
    if let Ok(parsed) = serde_json::from_str::<DetailStepPayload>(trimmed) {
        return Ok(parsed);
    }
    if let Ok(inner) = serde_json::from_str::<String>(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<DetailStepPayload>(&inner) {
            return Ok(parsed);
        }
    }
    Err(AppError::State("详情图滚动采集数据解析失败".into()))
}

fn merge_feedback_items(batches: &[Vec<String>], limit: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for batch in batches {
        for raw in batch {
            let trimmed = raw.trim();
            if trimmed.len() < 4 {
                continue;
            }
            let normalized = trimmed.to_string();
            if seen.insert(normalized.clone()) {
                out.push(normalized);
                if out.len() >= limit {
                    return out;
                }
            }
        }
    }
    out
}

fn merge_review_items(batches: &[Vec<CommerceReviewItem>], limit: usize) -> Vec<CommerceReviewItem> {
    let mut out: Vec<CommerceReviewItem> = Vec::new();
    let mut index_by_key: HashMap<String, usize> = HashMap::new();
    for batch in batches {
        for item in batch {
            let content = item.content.trim();
            if content.is_empty() && item.images.is_empty() {
                continue;
            }
            let prefix: String = content.chars().take(80).collect();
            let key = format!("{}|{}", item.date.trim(), prefix);
            if let Some(&idx) = index_by_key.get(&key) {
                let existing = &mut out[idx];
                if existing.author == "匿名买家" && !item.author.trim().is_empty() {
                    existing.author = item.author.trim().to_string();
                }
                if existing.vip_tag.is_empty() && !item.vip_tag.trim().is_empty() {
                    existing.vip_tag = item.vip_tag.trim().to_string();
                }
                if existing.sku.is_empty() && !item.sku.trim().is_empty() {
                    existing.sku = item.sku.trim().to_string();
                }
                if existing.append_content.is_empty() && !item.append_content.trim().is_empty() {
                    existing.append_content = item.append_content.trim().to_string();
                }
                if existing.merchant_reply.is_empty() && !item.merchant_reply.trim().is_empty() {
                    existing.merchant_reply = item.merchant_reply.trim().to_string();
                }
                for img in &item.images {
                    if !img.is_empty() && !existing.images.contains(img) && existing.images.len() < 9 {
                        existing.images.push(img.clone());
                    }
                }
            } else if out.len() < limit {
                let idx = out.len();
                index_by_key.insert(key.clone(), idx);
                out.push(CommerceReviewItem {
                    id: if item.id.trim().is_empty() { key } else { item.id.trim().to_string() },
                    author: if item.author.trim().is_empty() { "匿名买家".into() } else { item.author.trim().to_string() },
                    vip_tag: item.vip_tag.trim().to_string(),
                    date: item.date.trim().to_string(),
                    sku: item.sku.trim().to_string(),
                    rating: item.rating.trim().to_string(),
                    content: content.to_string(),
                    append_content: item.append_content.trim().to_string(),
                    merchant_reply: item.merchant_reply.trim().to_string(),
                    images: item.images.iter().filter(|u| !u.trim().is_empty()).cloned().collect(),
                });
            }
        }
    }
    out
}

fn merge_qa_items(batches: &[Vec<CommerceQaItem>], limit: usize) -> Vec<CommerceQaItem> {
    let mut out: Vec<CommerceQaItem> = Vec::new();
    let mut index_by_q: HashMap<String, usize> = HashMap::new();
    for batch in batches {
        for item in batch {
            let question = item.question.trim();
            if question.chars().count() < 3 {
                continue;
            }
            if let Some(&idx) = index_by_q.get(question) {
                let existing = &mut out[idx];
                for ans in &item.answers {
                    let clean = ans.trim();
                    if clean.chars().count() >= 2 && !existing.answers.iter().any(|a| a == clean) {
                        existing.answers.push(clean.to_string());
                    }
                }
                existing.answer_count = existing
                    .answer_count
                    .max(item.answer_count)
                    .max(existing.answers.len() as u32);
                if existing.date.is_empty() && !item.date.trim().is_empty() {
                    existing.date = item.date.trim().to_string();
                }
            } else if out.len() < limit {
                let mut answers = Vec::new();
                for ans in &item.answers {
                    let clean = ans.trim();
                    if clean.chars().count() >= 2 && !answers.iter().any(|a| a == clean) {
                        answers.push(clean.to_string());
                    }
                }
                let answer_count = item.answer_count.max(answers.len() as u32);
                let idx = out.len();
                index_by_q.insert(question.to_string(), idx);
                out.push(CommerceQaItem {
                    id: if item.id.trim().is_empty() {
                        question.chars().take(64).collect()
                    } else {
                        item.id.trim().to_string()
                    },
                    question: question.to_string(),
                    answer_count,
                    answers,
                    date: item.date.trim().to_string(),
                });
            }
        }
    }
    out
}

#[cfg(windows)]
async fn async_delay_ms(ms: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(ms));
    })
    .await;
}

#[cfg(windows)]
async fn delay_interruptible(ms: u64, cancel: &AtomicBool) -> bool {
    let mut elapsed = 0u64;
    while elapsed < ms {
        if cancel.load(Ordering::Relaxed) {
            return true;
        }
        let step = (ms - elapsed).min(120);
        async_delay_ms(step).await;
        elapsed += step;
    }
    cancel.load(Ordering::Relaxed)
}

#[cfg(windows)]
fn emit_collect_progress(app: &AppHandle, event: CommerceCollectProgressEvent) {
    let _ = app.emit_to("main", "commerce-collect-progress", event);
}

/// 随时中止当前商品标签正在进行的深度评价、问大家或详情图自动滚屏采集。
#[tauri::command]
pub fn commerce_cancel_collect(state: tauri::State<'_, AppState>, tab_id: String) -> AppResult<bool> {
    let _ = tab_label(&tab_id)?;
    Ok(state.request_commerce_cancel(&tab_id))
}

/// 在当前商品网页中温和自动分段滚动详情区，触发懒加载抓全完整详情图列表（最多 60 张），结束自动恢复原滚动位。
#[tauri::command]
pub async fn commerce_collect_detail_images(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    tab_id: String,
) -> AppResult<CommerceDetailCollectResult> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    #[cfg(windows)]
    {
        let cancel = Arc::new(AtomicBool::new(false));
        state.register_commerce_cancel(&tab_id, cancel.clone());
        let max_rounds = 12usize;
        let mut collected: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut initial_y = 0.0f64;
        let mut stopped = false;

        let run_step = |action: &'static str, restore_y: Option<f64>| {
            let restore_arg = restore_y
                .map(|v| format!("{v:.1}"))
                .unwrap_or_else(|| "null".to_string());
            let script = format!(
                "(() => {{ const collector = {FEEDBACK_COLLECT_SCRIPT}; const taobaoImages = {TAOBAO_IMAGES_SCRIPT}; return collector.collectDetailStep('{action}', {restore_arg}, taobaoImages); }})()"
            );
            let page = page.clone();
            async move { parse_detail_step_json(&eval_webview_json(page, &script).await?) }
        };

        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: "detail_images".into(),
                collected: 0,
                total_hint: None,
                round: 0,
                max_rounds,
                done: false,
                stopped: false,
                message: "正在定位商品图文详情区…".into(),
            },
        );

        let mut stale_rounds = 0usize;
        for round in 0..max_rounds {
            if cancel.load(Ordering::Relaxed) {
                stopped = true;
                break;
            }
            let action = if round == 0 { "init" } else { "step" };
            let step = match run_step(action, None).await {
                Ok(s) => s,
                Err(_) if !collected.is_empty() => break,
                Err(err) => {
                    state.release_commerce_cancel(&tab_id, &cancel);
                    return Err(err);
                }
            };
            if round == 0 {
                initial_y = step.initial_y;
            }
            let before = collected.len();
            for url in step.images {
                if seen.insert(url.clone()) && collected.len() < 60 {
                    collected.push(url);
                }
            }
            let added = collected.len().saturating_sub(before);
            if added == 0 {
                stale_rounds += 1;
            } else {
                stale_rounds = 0;
            }
            emit_collect_progress(
                &app,
                CommerceCollectProgressEvent {
                    tab_id: tab_id.clone(),
                    kind: "detail_images".into(),
                    collected: collected.len(),
                    total_hint: None,
                    round: round + 1,
                    max_rounds,
                    done: false,
                    stopped: false,
                    message: format!("正在自动滚屏加载详情图 · 已发现 {} 张…", collected.len()),
                },
            );
            if collected.len() >= 60 || (step.at_bottom && stale_rounds >= 2) {
                break;
            }
            if delay_interruptible(if round == 0 { 650 } else { 460 }, &cancel).await {
                stopped = true;
                break;
            }
        }

        let _ = run_step("restore", Some(initial_y)).await;
        state.release_commerce_cancel(&tab_id, &cancel);
        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: "detail_images".into(),
                collected: collected.len(),
                total_hint: None,
                round: max_rounds,
                max_rounds,
                done: true,
                stopped,
                message: if stopped {
                    format!("已停止滚屏采集，保留 {} 张详情图", collected.len())
                } else {
                    format!("详情图滚屏采集完成，共 {} 张", collected.len())
                },
            },
        );
        return Ok(CommerceDetailCollectResult {
            images: collected,
            stopped,
        });
    }

    #[cfg(not(windows))]
    {
        let _ = (page, state);
        Ok(CommerceDetailCollectResult::default())
    }
}

#[cfg(windows)]
async fn collect_jd_feedback(
    app: &AppHandle,
    tab_id: &str,
    page: tauri::Webview,
    url: &Url,
    kind: FeedbackKind,
    cancel: &AtomicBool,
) -> AppResult<CommerceFeedbackCollection> {
    let (kind_str, label_zh, limit, max_rounds) = match kind {
        FeedbackKind::Reviews => ("reviews", "用户评价", 180usize, 12usize),
        FeedbackKind::Qa => ("qa", "问大家", 80usize, 8usize),
    };
    let product_url = format!("{}{}", url.origin().ascii_serialization(), url.path());
    let expected_page = serde_json::Value::String(product_url);
    let read_stage = |action: &'static str| {
        let script = format!(
            "(() => {{
                if (location.origin + location.pathname !== {expected_page}) return null;
                const collectJdFeedback = {JD_FEEDBACK_SCRIPT}
                return collectJdFeedback('{kind_str}', '{action}', {limit});
            }})()"
        );
        let page = page.clone();
        async move { parse_feedback_stage_json(&eval_webview_json(page, &script).await?) }
    };

    let mut line_batches: Vec<Vec<String>> = Vec::new();
    let mut review_batches: Vec<Vec<CommerceReviewItem>> = Vec::new();
    let mut qa_batches: Vec<Vec<CommerceQaItem>> = Vec::new();
    let mut total_hint: Option<u32> = None;
    let mut stopped = false;
    let mut stale_rounds = 0usize;
    let mut last_count = 0usize;

    for round in 0..max_rounds {
        if cancel.load(Ordering::Relaxed) {
            stopped = true;
            break;
        }
        let action = if round == 0 { "open" } else { "scroll" };
        let stage = match read_stage(action).await {
            Ok(s) => s,
            Err(err) if line_batches.is_empty() && review_batches.is_empty() && qa_batches.is_empty() => {
                return Err(err);
            }
            Err(_) => break,
        };
        if stage.total_hint.is_some() {
            total_hint = stage.total_hint;
        }
        if !stage.items.is_empty() {
            line_batches.push(stage.items);
        }
        if !stage.reviews.is_empty() {
            review_batches.push(stage.reviews);
        }
        if !stage.qa.is_empty() {
            qa_batches.push(stage.qa);
        }
        let current_count = match kind {
            FeedbackKind::Reviews => merge_review_items(&review_batches, limit)
                .len()
                .max(merge_feedback_items(&line_batches, limit).len()),
            FeedbackKind::Qa => merge_qa_items(&qa_batches, limit)
                .len()
                .max(merge_feedback_items(&line_batches, limit).len()),
        };
        if current_count > last_count {
            stale_rounds = 0;
            last_count = current_count;
        } else {
            stale_rounds += 1;
        }
        emit_collect_progress(
            app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.to_string(),
                kind: kind_str.to_string(),
                collected: current_count,
                total_hint,
                round: round + 1,
                max_rounds,
                done: false,
                stopped: false,
                message: format!("正在深度采集{label_zh} · 已获取 {current_count} 条…"),
            },
        );
        if current_count >= limit || (!stage.clicked && round > 0 && stale_rounds >= 2) {
            break;
        }
        let delay = if matches!(kind, FeedbackKind::Reviews) && stage.clicked {
            2200
        } else if round == 0 {
            950
        } else {
            780
        };
        if delay_interruptible(delay, cancel).await {
            stopped = true;
            break;
        }
    }

    let reviews = merge_review_items(&review_batches, limit);
    let qa = merge_qa_items(&qa_batches, limit);
    let lines = merge_feedback_items(&line_batches, limit);
    Ok(CommerceFeedbackCollection {
        kind: kind_str.to_string(),
        total_hint,
        stopped,
        lines,
        reviews,
        qa,
    })
}

/// 采集当前商品页的「用户评价」或「问大家」结构化正文（自动展开弹窗、多轮滚动/翻页、实时进度推送、随时可停止）。
#[tauri::command]
pub async fn commerce_collect_feedback(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    tab_id: String,
    kind: FeedbackKind,
) -> AppResult<CommerceFeedbackCollection> {
    let label = tab_label(&tab_id)?;
    let page = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Invalid("当前商品网页尚未就绪".into()))?;

    let (kind_str, label_zh, limit, max_rounds) = match kind {
        FeedbackKind::Reviews => ("reviews", "用户评价", 180usize, 14usize),
        FeedbackKind::Qa => ("qa", "问大家", 80usize, 10usize),
    };

    #[cfg(windows)]
    {
        let cancel = Arc::new(AtomicBool::new(false));
        state.register_commerce_cancel(&tab_id, cancel.clone());
        emit_collect_progress(
            &app,
            CommerceCollectProgressEvent {
                tab_id: tab_id.clone(),
                kind: kind_str.to_string(),
                collected: 0,
                total_hint: None,
                round: 0,
                max_rounds,
                done: false,
                stopped: false,
                message: format!("正在定位并展开{label_zh}…"),
            },
        );

        let result = if page
            .url()
            .ok()
            .is_some_and(|u| matches!(u.host_str(), Some("item.jd.com" | "item.yiyaojd.com")))
        {
            let url = page.url().map_err(browser_error)?;
            collect_jd_feedback(&app, &tab_id, page.clone(), &url, kind, &cancel).await
        } else {
            let run_stage = |action: &'static str| {
                let script = format!(
                    "(() => {{ const collector = {FEEDBACK_COLLECT_SCRIPT}; return collector.collectFeedback('{kind_str}', '{action}', {limit}); }})()"
                );
                let page = page.clone();
                async move { parse_feedback_stage_json(&eval_webview_json(page, &script).await?) }
            };

            let mut line_batches: Vec<Vec<String>> = Vec::new();
            let mut review_batches: Vec<Vec<CommerceReviewItem>> = Vec::new();
            let mut qa_batches: Vec<Vec<CommerceQaItem>> = Vec::new();
            let mut total_hint: Option<u32> = None;
            let mut stopped = false;
            let mut stale_rounds = 0usize;
            let mut last_count = 0usize;

            for round in 0..max_rounds {
                if cancel.load(Ordering::Relaxed) {
                    stopped = true;
                    break;
                }
                let action = if round == 0 { "open" } else { "next" };
                let stage = match run_stage(action).await {
                    Ok(s) => s,
                    Err(err)
                        if line_batches.is_empty()
                            && review_batches.is_empty()
                            && qa_batches.is_empty() =>
                    {
                        state.release_commerce_cancel(&tab_id, &cancel);
                        return Err(err);
                    }
                    Err(_) => break,
                };
                if stage.total_hint.is_some() {
                    total_hint = stage.total_hint;
                }
                if !stage.items.is_empty() {
                    line_batches.push(stage.items);
                }
                if !stage.reviews.is_empty() {
                    review_batches.push(stage.reviews);
                }
                if !stage.qa.is_empty() {
                    qa_batches.push(stage.qa);
                }

                let current_count = match kind {
                    FeedbackKind::Reviews => merge_review_items(&review_batches, limit)
                        .len()
                        .max(merge_feedback_items(&line_batches, limit).len()),
                    FeedbackKind::Qa => merge_qa_items(&qa_batches, limit)
                        .len()
                        .max(merge_feedback_items(&line_batches, limit).len()),
                };

                if current_count > last_count {
                    stale_rounds = 0;
                    last_count = current_count;
                } else {
                    stale_rounds += 1;
                }

                let hint_suffix = total_hint
                    .map(|total| format!(" / 约 {total} 条"))
                    .unwrap_or_default();
                emit_collect_progress(
                    &app,
                    CommerceCollectProgressEvent {
                        tab_id: tab_id.clone(),
                        kind: kind_str.to_string(),
                        collected: current_count,
                        total_hint,
                        round: round + 1,
                        max_rounds,
                        done: false,
                        stopped: false,
                        message: format!(
                            "正在深度采集{label_zh} · 第 {}/{max_rounds} 轮 · 已获取 {current_count}{hint_suffix}",
                            round + 1
                        ),
                    },
                );

                if current_count >= limit {
                    break;
                }
                if total_hint.is_some_and(|total| total > 0 && current_count >= total as usize)
                    && stale_rounds >= 1
                {
                    break;
                }
                if round >= 1 && !stage.clicked && stale_rounds >= 2 {
                    break;
                }
                if stale_rounds >= 3 {
                    break;
                }

                let wait_ms = if round == 0 { 1050 } else { 720 };
                if delay_interruptible(wait_ms, &cancel).await {
                    stopped = true;
                    break;
                }
            }

            let reviews = merge_review_items(&review_batches, limit);
            let qa = merge_qa_items(&qa_batches, limit);
            let lines = merge_feedback_items(&line_batches, limit);
            Ok(CommerceFeedbackCollection {
                kind: kind_str.to_string(),
                total_hint,
                stopped,
                lines,
                reviews,
                qa,
            })
        };

        state.release_commerce_cancel(&tab_id, &cancel);
        if let Ok(ref res) = result {
            let final_count = match kind {
                FeedbackKind::Reviews => res.reviews.len().max(res.lines.len()),
                FeedbackKind::Qa => res.qa.len().max(res.lines.len()),
            };
            emit_collect_progress(
                &app,
                CommerceCollectProgressEvent {
                    tab_id: tab_id.clone(),
                    kind: kind_str.to_string(),
                    collected: final_count,
                    total_hint: res.total_hint,
                    round: max_rounds,
                    max_rounds,
                    done: true,
                    stopped: res.stopped,
                    message: if res.stopped {
                        format!("已停止采集{label_zh}，保留 {final_count} 条")
                    } else {
                        format!("{label_zh}采集完成，共 {final_count} 条")
                    },
                },
            );
        }
        return result;
    }

    #[cfg(not(windows))]
    {
        let _ = (page, state, limit, max_rounds, label_zh);
        Ok(CommerceFeedbackCollection {
            kind: kind_str.to_string(),
            ..Default::default()
        })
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

fn commerce_export_directory(state: &AppState, kind: CommerceExportKind, folder_name: &str) -> PathBuf {
    let root = match kind {
        CommerceExportKind::Images | CommerceExportKind::DetailLong => {
            state.current_output_dir().join("上传素材")
        }
        CommerceExportKind::Info
        | CommerceExportKind::SkuList
        | CommerceExportKind::Video
        | CommerceExportKind::Feedback => state.0.data_dir.join("outputs").join("commerce_exports"),
    };
    root.join(sanitize_export_folder(folder_name))
}

/// 将商品信息、SKU列表、主图、SKU图、详情图片、详情长图或视频安全导出到本地文件夹。
#[tauri::command]
pub async fn commerce_export_materials(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    input: CommerceExportInput,
) -> AppResult<CommerceExportResult> {
    let export_dir = commerce_export_directory(&state, input.kind, &input.folder_name);
    let development = app.config().build.dev_url.clone();

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommerceExportResult> {
        std::fs::create_dir_all(&export_dir)
            .map_err(|err| AppError::State(format!("创建商品导出目录失败：{err}")))?;

        let dir_path = export_dir.to_string_lossy().to_string();
        match input.kind {
            CommerceExportKind::Info | CommerceExportKind::SkuList | CommerceExportKind::Feedback => {
                let text = input.text_content.unwrap_or_default();
                if text.trim().is_empty() {
                    return Err(AppError::Invalid("当前暂无可导出的文本资料".into()));
                }
                let ext = match input
                    .file_ext
                    .as_deref()
                    .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
                    .as_deref()
                {
                    Some("csv") => "csv",
                    Some("md") => "md",
                    Some("txt") => "txt",
                    _ => match input.kind {
                        CommerceExportKind::Info => "md",
                        _ => "txt",
                    },
                };
                let feedback_file = format!(
                    "{}.{ext}",
                    sanitize_export_folder(input.prefix.as_deref().unwrap_or("用户反馈"))
                );
                let filename = match input.kind {
                    CommerceExportKind::Info => format!("商品信息.{ext}"),
                    CommerceExportKind::SkuList => format!("SKU规格列表.{ext}"),
                    CommerceExportKind::Feedback => feedback_file,
                    _ => format!("资料.{ext}"),
                };
                let target = export_dir.join(&filename);
                let payload = if input.utf8_bom.unwrap_or(ext == "csv") && !text.starts_with('\u{feff}') {
                    format!("\u{feff}{text}")
                } else {
                    text
                };
                std::fs::write(&target, payload.as_bytes())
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
                    48
                } else {
                    60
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

#[derive(Clone, Copy)]
struct StitchOptions {
    max_width: u32,
    max_height: u32,
}

fn stitch_vertical_images_with_options(
    images: &[image::DynamicImage],
    options: StitchOptions,
) -> AppResult<(RgbaImage, bool)> {
    if images.is_empty() {
        return Err(AppError::Invalid("没有可拼接的图片".into()));
    }
    let valid: Vec<&image::DynamicImage> = images
        .iter()
        .filter(|img| img.width() > 0 && img.height() > 0)
        .collect();
    if valid.is_empty() {
        return Err(AppError::Invalid("未能解析有效商品图片".into()));
    }

    let base_w = valid
        .iter()
        .map(|img| img.width())
        .max()
        .unwrap_or(750)
        .clamp(320, options.max_width);

    // 先估算在 base_w 下的完整总高度；超限时优先整体等比缩放保留全部详情内容不截断腰斩
    let raw_total_h: f64 = valid
        .iter()
        .map(|img| {
            let (w, h) = img.dimensions();
            ((h as f64) * (base_w as f64) / (w as f64)).max(1.0)
        })
        .sum();

    let (target_w, scaled_down) = if raw_total_h > options.max_height as f64 {
        let ratio = (options.max_height as f64) / raw_total_h;
        let fitted_w = ((base_w as f64) * ratio).floor().max(320.0) as u32;
        (fitted_w, true)
    } else {
        (base_w, false)
    };

    let mut resized: Vec<RgbaImage> = Vec::with_capacity(valid.len());
    let mut total_h: u32 = 0;
    for img in valid {
        let (w, h) = img.dimensions();
        let scaled_h = (((h as f64) * (target_w as f64) / (w as f64)).round() as u32).max(1);
        if total_h.saturating_add(scaled_h) > options.max_height {
            let remaining = options.max_height.saturating_sub(total_h);
            if remaining >= 120 {
                let full = img
                    .resize_exact(target_w, scaled_h, FilterType::Triangle)
                    .to_rgba8();
                let cropped = image::imageops::crop_imm(&full, 0, 0, target_w, remaining).to_image();
                total_h += remaining;
                resized.push(cropped);
            }
            break;
        }
        resized.push(
            img.resize_exact(target_w, scaled_h, FilterType::Triangle)
                .to_rgba8(),
        );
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
    Ok((canvas, scaled_down))
}

fn stitch_vertical_images(images: &[image::DynamicImage]) -> AppResult<RgbaImage> {
    let (img, _) = stitch_vertical_images_with_options(
        images,
        StitchOptions {
            max_width: MAX_STITCH_WIDTH_HD,
            max_height: MAX_STITCH_HEIGHT_HD,
        },
    )?;
    Ok(img)
}

fn download_public_images(
    raw_urls: Vec<String>,
    development: Option<&Url>,
    limit: usize,
) -> AppResult<Vec<(String, image::DynamicImage)>> {
    let valid_urls: Vec<Url> = raw_urls
        .into_iter()
        .filter_map(|raw| Url::parse(raw.trim()).ok())
        .filter(|parsed| is_public_fetch_url(parsed, development))
        .take(limit)
        .collect();
    if valid_urls.is_empty() {
        return Err(AppError::Invalid("当前商品页暂无可下载的公开图片链接".into()));
    }

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(14))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36")
        .build()
        .map_err(|err| AppError::State(format!("初始化图片下载客户端失败：{err}")))?;

    let mut decoded = Vec::new();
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
        if let Ok(img) = image::load_from_memory(&bytes) {
            decoded.push((target.to_string(), img));
        }
    }
    Ok(decoded)
}

/// 将详情图按高清无截断模式拼接为完整 PNG，并返回本地路径与实际像素尺寸，供弹窗预览或继续发送画布。
#[tauri::command]
pub async fn commerce_build_detail_long(
    app: AppHandle,
    urls: Vec<String>,
) -> AppResult<CommerceDetailLongPreview> {
    let development = app.config().build.dev_url.clone();
    let cache_dir: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(browser_error)?
        .join("outputs")
        .join("commerce_cache");

    tauri::async_runtime::spawn_blocking(move || -> AppResult<CommerceDetailLongPreview> {
        std::fs::create_dir_all(&cache_dir)
            .map_err(|err| AppError::State(format!("创建商品图片缓存目录失败：{err}")))?;
        let downloaded = download_public_images(urls, development.as_ref(), 48)?;
        if downloaded.is_empty() {
            return Err(AppError::State("未能下载到可用的详情图，请稍后重试".into()));
        }
        let count = downloaded.len();
        let imgs: Vec<image::DynamicImage> = downloaded.into_iter().map(|(_, img)| img).collect();
        let (stitched, scaled) = stitch_vertical_images_with_options(
            &imgs,
            StitchOptions {
                max_width: MAX_STITCH_WIDTH_HD,
                max_height: MAX_STITCH_HEIGHT_HD,
            },
        )?;
        let (width, height) = stitched.dimensions();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let file_path = cache_dir.join(format!("detail_long_hd_{stamp}.png"));
        stitched
            .save_with_format(&file_path, ImageFormat::Png)
            .map_err(|err| AppError::State(format!("保存高清详情长图失败：{err}")))?;
        Ok(CommerceDetailLongPreview {
            path: file_path.to_string_lossy().to_string(),
            width,
            height,
            image_count: count,
            scaled,
        })
    })
    .await
    .map_err(|err| AppError::State(format!("拼接高清详情长图任务中断：{err}")))?
}

/// 将勾选的商品图片、高清详情长图或整理后的评价/问大家文本一键发送到指定小美画布。
#[tauri::command]
pub async fn commerce_send_assets_to_canvas(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    input: CommerceSendToCanvasInput,
) -> AppResult<CanvasProject> {
    let canvas_id = input.canvas_id.trim().to_string();
    if canvas_id.is_empty() {
        return Err(AppError::Invalid("请先选择目标画布".into()));
    }
    let stitch_long = input.stitch_long.unwrap_or(false);
    let group_as_gallery = input.group_as_gallery.unwrap_or(true);
    let has_prompt = input
        .prompt_text
        .as_deref()
        .is_some_and(|t| !t.trim().is_empty());
    let local_paths: Vec<String> = input
        .local_image_paths
        .unwrap_or_default()
        .into_iter()
        .filter(|p| !p.trim().is_empty() && PathBuf::from(p.trim()).is_file())
        .collect();
    if input.image_urls.is_empty() && local_paths.is_empty() && !has_prompt {
        return Err(AppError::Invalid("请至少选择一项图片或文本再发送到画布".into()));
    }

    let safe_title = sanitize_export_folder(&input.title);
    let dest_dir = state
        .current_output_dir()
        .join("上传素材")
        .join(&safe_title);
    let development = app.config().build.dev_url.clone();
    let image_urls = input.image_urls;

    let prepared_images: Vec<(String, String)> =
        tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<(String, String)>> {
            let mut result: Vec<(String, String)> = Vec::new();

            if !image_urls.is_empty() {
                std::fs::create_dir_all(&dest_dir)
                    .map_err(|err| AppError::State(format!("创建商品画布素材目录失败：{err}")))?;
                let limit = if stitch_long { 48 } else { 30 };
                let downloaded = download_public_images(image_urls, development.as_ref(), limit)?;
                if stitch_long {
                    if downloaded.is_empty() {
                        return Err(AppError::State("未能下载到可用的详情图进行拼接".into()));
                    }
                    let imgs: Vec<image::DynamicImage> =
                        downloaded.into_iter().map(|(_, img)| img).collect();
                    let stitched = stitch_vertical_images(&imgs)?;
                    let stamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0);
                    let path = dest_dir.join(format!("详情长图_{stamp}.png"));
                    stitched
                        .save_with_format(&path, ImageFormat::Png)
                        .map_err(|err| AppError::State(format!("保存详情长图失败：{err}")))?;
                    result.push((
                        path.to_string_lossy().to_string(),
                        format!("{safe_title} · 详情长图"),
                    ));
                } else {
                    for (idx, (url, img)) in downloaded.into_iter().enumerate() {
                        let mut hasher = Sha256::new();
                        hasher.update(url.as_bytes());
                        let digest = format!("{:x}", hasher.finalize());
                        let path = dest_dir.join(format!("{safe_title}_{:02}_{}.png", idx + 1, &digest[..8]));
                        img.save_with_format(&path, ImageFormat::Png)
                            .map_err(|err| AppError::State(format!("保存商品图片失败：{err}")))?;
                        result.push((
                            path.to_string_lossy().to_string(),
                            format!("{safe_title}_{:02}", idx + 1),
                        ));
                    }
                }
            }

            for (idx, path) in local_paths.into_iter().enumerate() {
                let label = PathBuf::from(&path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("{safe_title}_本地_{:02}", idx + 1));
                result.push((path, label));
            }
            Ok(result)
        })
        .await
        .map_err(|err| AppError::State(format!("准备画布素材任务中断：{err}")))??;

    if prepared_images.is_empty() && !has_prompt {
        return Err(AppError::State("未能获取到可发送到画布的有效素材".into()));
    }

    let conn = lock(&state)?;
    append_canvas_commerce_assets(
        &conn,
        &canvas_id,
        prepared_images,
        Some(input.title),
        group_as_gallery,
        input.prompt_text,
    )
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
    let max_count = if stitch { 32 } else { 6 };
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
            .timeout(Duration::from_secs(12))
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
            let (stitched, _) = stitch_vertical_images_with_options(
                &decoded_images,
                StitchOptions {
                    max_width: MAX_STITCH_WIDTH_AI,
                    max_height: MAX_STITCH_HEIGHT_AI,
                },
            )?;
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
    let taobao_item = matches!(
        base_url.host_str(),
        Some("detail.tmall.com" | "detail.tmall.hk" | "item.taobao.com")
    ) && base_url.path().eq_ignore_ascii_case("/item.htm");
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
            && !taobao_item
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
    fn commerce_image_exports_are_discovered_under_uploaded_assets() {
        let root = std::env::temp_dir().join(format!("xm-commerce-{}", uuid::Uuid::new_v4()));
        let asset_root = root.join("图片空间");
        let data_dir = root.join("应用数据");
        let conn = crate::db::open_in_memory().unwrap();
        let state = AppState::new(conn, asset_root.clone(), data_dir.clone()).unwrap();
        let product = "商品/标题_12345";
        let asset_folder = PathBuf::from("上传素材").join("商品_标题_12345");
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
    fn parse_feedback_stage_json_handles_stage_array_and_wrapped() {
        let stage = parse_feedback_stage_json(r#"{"clicked":true,"items":["[2026-11-08] 效果特别好"]}"#).unwrap();
        assert!(stage.clicked);
        assert_eq!(stage.items, vec!["[2026-11-08] 效果特别好"]);

        let arr = parse_feedback_stage_json(r#"["包装很好","物流很快"]"#).unwrap();
        assert!(!arr.clicked);
        assert_eq!(arr.items, vec!["包装很好", "物流很快"]);

        let wrapped = serde_json::to_string(r#"{"clicked":false,"items":["便携装适合外出吗？"]}"#).unwrap();
        let stage2 = parse_feedback_stage_json(&wrapped).unwrap();
        assert_eq!(stage2.items, vec!["便携装适合外出吗？"]);

        let merged = merge_feedback_items(
            &[
                vec!["包装很好".into(), "短".into()],
                vec!["包装很好".into(), "物流很快".into()],
            ],
            10,
        );
        assert_eq!(merged, vec!["包装很好", "物流很快"]);
    }

    #[test]
    fn stitch_vertical_images_combines_heights_with_width_cap() {
        let img1 = DynamicImage::ImageRgba8(RgbaImage::new(400, 200));
        let img2 = DynamicImage::ImageRgba8(RgbaImage::new(800, 400));
        let out = stitch_vertical_images(&[img1, img2]).unwrap();
        assert_eq!(out.width(), 800);
        assert_eq!(out.height(), 800);
    }

    #[test]
    fn stitch_vertical_images_scales_down_instead_of_truncating_tall_pages() {
        // 4 张 1200x1000 在 max_height=2000 下应等比缩放到 600px 宽、总高 2000px，完整保留 4 张不腰斩
        let parts: Vec<DynamicImage> = (0..4)
            .map(|_| DynamicImage::ImageRgba8(RgbaImage::new(1200, 1000)))
            .collect();
        let (out, scaled) = stitch_vertical_images_with_options(
            &parts,
            StitchOptions {
                max_width: 1200,
                max_height: 2000,
            },
        )
        .unwrap();
        assert!(scaled);
        assert_eq!(out.width(), 600);
        assert_eq!(out.height(), 2000);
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
}
