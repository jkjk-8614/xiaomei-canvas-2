#[cfg(windows)]
pub(super) const JD_FEEDBACK_SCRIPT: &str = include_str!("../commerce_jd_feedback.js");

#[cfg(windows)]
pub(super) const FEEDBACK_COLLECT_SCRIPT: &str = include_str!("../commerce_feedback_collect.js");

#[cfg(windows)]
pub(super) const TAOBAO_IMAGES_SCRIPT: &str = include_str!("../commerce_taobao_images.js");

#[cfg(windows)]
pub(super) const OPEN_JD_DETAILS_SCRIPT: &str = r#"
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
pub(super) const NEW_WINDOW_COMPAT_SCRIPT: &str = r#"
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
pub(super) const EXTRACT_PRODUCT_DOM_SCRIPT: &str = concat!(
    "(function () {\nconst collectJdFeedback = ",
    include_str!("../commerce_jd_feedback.js"),
    ";\nconst commerceCollector = ",
    include_str!("../commerce_feedback_collect.js"),
    ";\nconst taobaoImageReader = ",
    include_str!("../commerce_taobao_images.js"),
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
