(() => {
  const gallerySelector = '[class*="picGallery" i], [class*="pic-gallery" i], #J_UlThumb, #J_ThumbView';
  const detailSelector = [
    '#J-detail-content', '#J_DivItemDesc', '#description', '#desc',
    '[id*="imageTextInfo" i]', '[class*="descV8" i]', '[class*="Desc--"]',
    '[class*="detail-desc" i]', '[class*="detail-content" i]',
    '[class*="detailContent" i]', '[class*="descContent" i]',
    '[class*="desc-content" i]', '[class*="ImageText" i]',
  ].join(', ');
  const unrelatedSection = [
    '[class*="recommend" i]', '[class*="guess" i]', '[class*="review" i]',
    '[class*="comment" i]', '[class*="sku" i]',
  ].join(', ');
  const excludedDetailSection = `${unrelatedSection}, .descV8-declaration-image`;
  const imageAttributes = [
    'data-src', 'data-ks-lazyload', 'data-lazyload', 'data-original',
    'data-lazy-src', 'data-actualsrc',
  ];
  const isProductPage = /^(?:detail\.tmall\.(?:com|hk)|item\.taobao\.com)$/i.test(location.hostname)
    && /^\/item\.htm$/i.test(location.pathname);

  function productImage(raw) {
    if (!raw || /^(?:#|null$|undefined$)/i.test(raw.trim())) return null;
    try {
      const image = new URL(raw, document.baseURI);
      if (!/^https?:$/.test(image.protocol)) return null;
      if (/(?:^|[/_-])(?:placeholder|loading|avatar|favicon|icon|qrcode|logo)(?:[/_.-]|$)|\.svg$|[-_]1[x-]1\.gif$/i.test(image.pathname)) return null;

      const aliCdn = /(?:^|\.)(?:alicdn\.com|taobaocdn\.com|tbcdn\.cn)$/i.test(image.hostname);
      if (aliCdn) {
        image.pathname = image.pathname.replace(
          /(\.(?:jpe?g|png|webp|avif))(?:(?:_(?:\d+x\d+[a-z0-9]*|q\d+|sum|b)(?:\.(?:jpe?g|png|webp|avif))?)|(?:_\.(?:webp|avif)))+$/i,
          '$1',
        );
      }
      image.hash = '';
      const key = aliCdn && /\.(?:jpe?g|png|webp|avif|gif)$/i.test(image.pathname)
        ? image.pathname
        : image.href;
      return { key, url: image.href };
    } catch {
      return null;
    }
  }

  function fromImg(img) {
    for (const attr of imageAttributes) {
      const source = productImage(img.getAttribute(attr));
      if (source) return source;
    }
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width && height && width < 40 && height < 40) return null;
    return productImage(img.currentSrc) ?? productImage(img.getAttribute('src'));
  }

  function detailRoots() {
    const scoped = [...document.querySelectorAll(detailSelector)]
      .filter((node) => !node.closest(excludedDetailSection));
    return scoped.length ? scoped : [...document.querySelectorAll('#detail, #J_Detail')];
  }

  function readMainImages() {
    const galleries = [...document.querySelectorAll(gallerySelector)];
    const thumbnails = galleries.flatMap((gallery) =>
      [...gallery.querySelectorAll('img')].filter((img) =>
        img.closest('#J_UlThumb, #J_ThumbView, [class*="thumb" i]')));
    const galleryImages = thumbnails.length ? thumbnails : galleries.flatMap((gallery) => [...gallery.querySelectorAll('img')]);
    const images = new Map();
    for (const img of galleryImages) {
      if (img.closest(unrelatedSection)) continue;
      const source = fromImg(img);
      if (source && !images.has(source.key)) images.set(source.key, source.url);
      if (images.size >= 12) break;
    }
    if (!images.size) {
      const booth = document.querySelector('img#J_ImgBooth');
      const fallback = (booth && fromImg(booth))
        || productImage(document.querySelector('meta[property="og:image"]')?.getAttribute('content'));
      if (fallback) images.set(fallback.key, fallback.url);
    }
    return images;
  }

  function read() {
    const main = readMainImages();
    const detail = new Map();
    const roots = detailRoots();
    const candidates = document.querySelectorAll('img, [style*="background"], [data-bg], [data-background-image]');
    function addDetail(source) {
      if (source && !main.has(source.key) && !detail.has(source.key) && detail.size < 60) {
        detail.set(source.key, source.url);
      }
    }
    for (const node of candidates) {
      if (detail.size >= 60) break;
      if (!roots.some((root) => root.contains(node)) || node.closest(excludedDetailSection)) continue;
      if (node.tagName === 'IMG') {
        if (node.getAttribute('alt')?.trim() === '价格说明') continue;
        addDetail(fromImg(node));
      } else {
        const lazy = productImage(node.getAttribute('data-bg') || node.getAttribute('data-background-image'));
        if (lazy) {
          addDetail(lazy);
          continue;
        }
        for (const match of node.style.backgroundImage.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
          addDetail(productImage(match[1]));
        }
      }
    }
    return { mainImages: [...main.values()], detailImages: [...detail.values()] };
  }

  return { isProductPage, read, detailAnchor: () => detailRoots()[0] };
})()
