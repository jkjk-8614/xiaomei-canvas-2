(() => {
  function cleanText(raw, limit) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    return limit && text.length > limit ? text.slice(0, limit) : text;
  }

  function absUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s || s.startsWith('data:') || /\.svg(\?|$)/i.test(s)) return '';
    if (s.startsWith('//')) s = window.location.protocol + s;
    try {
      const u = new URL(s, document.baseURI || window.location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.href
        .replace(/_\d+x\d+[^/?#]*(\.(?:jpg|jpeg|png|webp))(_\.webp)?$/i, '$1')
        .replace(/_\d+x\d+q\d+\.jpg_\.webp$/i, '')
        .replace(/_\d+x\d+\.jpg_\.webp$/i, '');
    } catch {
      return '';
    }
  }

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function parseCountHint(reList) {
    const nodes = document.querySelectorAll('h1,h2,h3,h4,a,button,span,div,li');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.children.length > 3 || !isVisible(el)) continue;
      const text = cleanText(el.textContent, 36);
      if (!text) continue;
      for (let r = 0; r < reList.length; r++) {
        const m = text.match(reList[r]);
        if (m && m[1]) {
          const base = Number(m[1]);
          if (Number.isFinite(base) && base > 0) {
            return m[2] && /[万wW]/.test(m[2]) ? Math.round(base * 10000) : Math.round(base);
          }
        }
      }
    }
    return null;
  }

  function findScrollableContainer(root) {
    if (!root) return null;
    const candidates = [root, ...root.querySelectorAll('div, ul, section, main')];
    let best = null;
    let bestSpan = 0;
    for (let i = 0; i < candidates.length; i++) {
      const box = candidates[i];
      if (!isVisible(box)) continue;
      const span = box.scrollHeight - box.clientHeight;
      if (span < 40 || box.clientHeight < 120) continue;
      const cs = window.getComputedStyle(box);
      const oy = cs ? cs.overflowY : '';
      if (box === root || oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
        if (box.scrollTop + box.clientHeight < box.scrollHeight - 16 && span > bestSpan) {
          best = box;
          bestSpan = span;
        }
      }
    }
    return best;
  }

  function scrollBoxDown(box) {
    if (!box) return false;
    const before = box.scrollTop;
    const delta = Math.max(460, Math.round(box.clientHeight * 0.85));
    box.scrollTop = Math.min(box.scrollHeight, before + delta);
    try {
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: delta, bubbles: true, cancelable: true }));
    } catch {
      // 忽略虚拟事件不支持
    }
    return box.scrollTop > before + 4;
  }

  function clickControlByPattern(root, exactRe, skipRe) {
    const scope = root || document;
    const nodes = scope.querySelectorAll('button, a, [role="button"], [role="tab"], div, span');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.children.length > 3 || !isVisible(el)) continue;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      if (/disabled/i.test(String(el.className || ''))) continue;
      const text = cleanText(el.textContent, 28);
      if (!text || (skipRe && skipRe.test(text))) continue;
      if (exactRe.test(text)) {
        try {
          el.scrollIntoView({ behavior: 'instant', block: 'center' });
          el.click();
          return true;
        } catch {
          return false;
        }
      }
    }
    return false;
  }

  /* ============================ 用户评价结构化提取 ============================ */
  const dateRe = /(?:^|[^\d])(20[12]\d[-/.年](?:0?[1-9]|1[0-2])[-/.月](?:0?[1-9]|[12]\d|3[01])日?)(?:[^\d]|$)/;
  const relDateRe = /^\s*\d+\s*(?:天前|个月前|周前|小时前|分钟前)\s*$/;
  const badDateCtxRe = /预售|发货|尾款|活动|截止|定金|出货日期|预计|保质期|生产日期|营业执照|预计\d+小时/;
  const reviewNoiseRe = /^(有用|有用\s*\d*|回复|举报|分享|点赞|展开|收起|展开全文|默认排序|按时间|时间排序|查看全部评价|查看全部|全部评价|全部|好评|中评|差评|追评|有图|视频|有图\/视频|此用户没有填写评价[。.]?|系统默认好评[。.]?|该用户觉得商品很好[。.]?)$/i;
  const vipRe = /^(88VIP|VIP\d*|超级会员|回头客|复购\d*次?|PLUS会员|黑钻|金牌买家|已购用户)$/i;
  const appendMarkerRe = /^(?:\d+\s*(?:天后|个月后|周后)?\s*追评|用户\d*天后追评|追加评论|追评)[:：]?\s*/;
  const replyMarkerRe = /^(?:商家回复|掌柜回复|卖家回复|客服回复|官方回复|解释)[:：]?\s*/;
  const specMarkerRe = /^(?:已购|颜色分类|颜色|尺码|尺寸|规格|款式|型号|套餐|净含量)[:：]\s*/;

  function findReviewDialog() {
    const candidates = document.querySelectorAll(
      'dialog[open], [role="dialog"], [class*="Drawer" i], [class*="drawer" i], [class*="Modal" i], [class*="modal" i], [class*="Dialog" i], [class*="popup" i], [class*="RateModal" i], [class*="CommentDrawer" i]',
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 260 || rect.height < 220) continue;
      const txt = String(el.innerText || '');
      if ((dateRe.test(txt) || /好评|差评|追评|全部评价|用户评价|宝贝评价/.test(txt)) && txt.length >= 24) {
        return el;
      }
    }
    return null;
  }

  function extractReviewImages(card) {
    const urls = [];
    const imgs = card.querySelectorAll('img');
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      if (!isVisible(img)) continue;
      const rect = img.getBoundingClientRect();
      const w = img.naturalWidth || rect.width || 0;
      const h = img.naturalHeight || rect.height || 0;
      const cls = String(img.className || '') + ' ' + String(img.parentElement?.className || '');
      // 过滤买家头像、VIP 徽标、小图标
      if (/avatar|head|icon|badge|vip|star|medal|level|emoji/i.test(cls)) continue;
      if (rect.width > 0 && rect.width < 42 && rect.height < 42) continue;
      if (w > 0 && (w < 48 || h < 48)) continue;
      const src = absUrl(
        img.getAttribute('data-origin')
          || img.getAttribute('data-src')
          || img.getAttribute('data-ks-lazyload')
          || img.currentSrc
          || img.getAttribute('src')
          || '',
      );
      if (!src) continue;
      if (/avatar|headimg|tps-\d+-\d+\.png|icon/i.test(src) && w < 120) continue;
      if (urls.indexOf(src) === -1) urls.push(src);
      if (urls.length >= 9) break;
    }
    return urls;
  }

  function parseReviewCard(card, fallbackDate) {
    const rawLines = String(card.innerText || card.textContent || '')
      .split(/\r?\n+/)
      .map((l) => cleanText(l, 600))
      .filter(Boolean);
    if (!rawLines.length) return null;

    let author = '';
    let vipTag = '';
    let date = fallbackDate || '';
    let sku = '';
    let rating = '';
    const bodyLines = [];
    const appendLines = [];
    const replyLines = [];
    let mode = 'body';

    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      if (!line || reviewNoiseRe.test(line) || /^\d+$/.test(line)) continue;

      if (vipRe.test(line)) {
        if (!vipTag) vipTag = line;
        continue;
      }

      if (replyMarkerRe.test(line)) {
        mode = 'reply';
        const rest = cleanText(line.replace(replyMarkerRe, ''), 400);
        if (rest && !reviewNoiseRe.test(rest)) replyLines.push(rest);
        continue;
      }

      if (appendMarkerRe.test(line)) {
        mode = 'append';
        const rest = cleanText(line.replace(appendMarkerRe, ''), 400);
        if (rest && !reviewNoiseRe.test(rest)) appendLines.push(rest);
        continue;
      }

      if (specMarkerRe.test(line) && line.length < 96) {
        if (!sku) sku = line;
        continue;
      }

      const dm = line.match(dateRe);
      if (dm || relDateRe.test(line)) {
        const matchedDate = dm ? dm[1] : line;
        if (!date) date = matchedDate;
        const remainder = cleanText(
          line.replace(dateRe, ' ').replace(relDateRe, ' ').replace(/^[·•|\-/\s]+/, ''),
          180,
        );
        if (remainder && remainder.length >= 2 && !reviewNoiseRe.test(remainder)) {
          if (specMarkerRe.test(remainder) || (!sku && remainder.length <= 64 && !/[，。！？,.!?]/.test(remainder))) {
            sku = sku ? `${sku} · ${remainder}` : remainder;
          } else if (mode === 'append') {
            appendLines.push(remainder);
          } else if (mode === 'reply') {
            replyLines.push(remainder);
          } else {
            bodyLines.push(remainder);
          }
        }
        continue;
      }

      if (
        !author
        && i <= 1
        && line.length <= 22
        && !/[，。！？,.!?:：]/.test(line)
        && rawLines.length >= 3
      ) {
        // 检查昵称里是否粘连 88VIP
        const vipInline = line.match(/(88VIP|超级会员|回头客)/i);
        if (vipInline) {
          vipTag = vipTag || vipInline[1];
          author = cleanText(line.replace(vipInline[1], ''), 24);
        } else {
          author = line;
        }
        continue;
      }

      if (mode === 'reply') {
        replyLines.push(line);
      } else if (mode === 'append') {
        appendLines.push(line);
      } else if (line.length >= 2) {
        bodyLines.push(line);
      }
    }

    const content = cleanText(bodyLines.join(' '), 600);
    const appendContent = cleanText(appendLines.join(' '), 400);
    const merchantReply = cleanText(replyLines.join(' '), 400);
    const images = extractReviewImages(card);

    if (content.length < 3 && appendContent.length < 3 && images.length === 0) return null;
    if (content && reviewNoiseRe.test(content) && !appendContent && images.length === 0) return null;

    const cleanBody = content || (images.length > 0 ? '（买家上传了晒单图片）' : appendContent);
    const keyBase = `${date}|${author}|${cleanBody.slice(0, 64)}`;
    return {
      id: keyBase,
      author: author || '匿名买家',
      vipTag,
      date,
      sku,
      rating,
      content: cleanBody,
      appendContent,
      merchantReply,
      images,
    };
  }

  function formatReviewLine(item) {
    const meta = [item.date, item.sku].filter(Boolean).join(' · ');
    const prefix = meta ? `[${meta}] ` : '';
    const extra = [
      item.appendContent ? ` [追评：${item.appendContent}]` : '',
      item.merchantReply ? ` [商家回复：${item.merchantReply}]` : '',
    ].join('');
    return `${prefix}${item.content}${extra}`;
  }

  function extractStructuredReviews(root, limit) {
    if (!root) return [];
    const results = [];
    const seenKeys = new Set();
    const seenCards = new Set();

    function pushItem(item) {
      if (!item || results.length >= limit) return;
      const dedupeKey = `${item.date}|${item.content.slice(0, 80)}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      results.push(item);
    }

    // 路径 1：基于常见评价卡片选择器
    const cardSelectors = [
      '[class*="Comment--item" i]',
      '[class*="comment-item" i]',
      '[class*="RateItem" i]',
      '[class*="rate-item" i]',
      '[class*="review-item" i]',
      '[data-hook="review"]',
    ];
    for (let s = 0; s < cardSelectors.length; s++) {
      const cards = root.querySelectorAll(cardSelectors[s]);
      for (let i = 0; i < cards.length; i++) {
        if (results.length >= limit) break;
        const card = cards[i];
        if (!isVisible(card) || seenCards.has(card)) continue;
        const txt = String(card.innerText || '');
        if (txt.length < 8 || txt.length > 2600) continue;
        seenCards.add(card);
        const parsed = parseReviewCard(card, '');
        pushItem(parsed);
      }
    }

    // 路径 2：以评价日期为锚点向上寻找评价卡片（兼容淘宝/天猫新版混淆类名）
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (results.length >= limit) break;
      const raw = cleanText(node.nodeValue, 140);
      if (!raw || raw.length > 100) continue;
      const dm = raw.match(dateRe);
      if (!dm && !relDateRe.test(raw)) continue;
      const parentEl = node.parentElement;
      if (!parentEl || !isVisible(parentEl)) continue;
      const tag = parentEl.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;
      if (badDateCtxRe.test(cleanText(parentEl.textContent, 160))) continue;

      let card = null;
      let cur = parentEl;
      for (let up = 0; up < 7 && cur && cur !== document.body; up++) {
        cur = cur.parentElement;
        if (!cur) break;
        const ct = String(cur.innerText || cur.textContent || '').trim();
        if (ct.length < 10 || ct.length > 2200) continue;
        if (/查看全部评价/.test(ct) && /用户评价\s*[·•]/.test(ct)) break;
        if (/图文详情/.test(ct) && /参数信息/.test(ct)) break;
        const allDates = ct.match(/20[12]\d[-/.年](?:0?[1-9]|1[0-2])[-/.月](?:0?[1-9]|[12]\d|3[01])/g);
        if (allDates && allDates.length > 2) break;
        card = cur;
        if (ct.length >= 28) break;
      }
      if (!card || seenCards.has(card)) continue;
      seenCards.add(card);
      const parsed = parseReviewCard(card, dm ? dm[1] : raw);
      pushItem(parsed);
    }

    // 路径 3：纯正文选择器兜底
    if (results.length === 0) {
      const contentSelectors = [
        '[class*="Comment--content" i]',
        '[class*="Comment--text" i]',
        '[class*="comment-con" i]',
        '[class*="comment-content" i]',
        '[class*="review-content" i]',
        '[class*="RateContent" i]',
        '[class*="rate-fulltxt" i]',
        '[data-hook="review-body"]',
      ];
      for (let si = 0; si < contentSelectors.length; si++) {
        const nodes = root.querySelectorAll(contentSelectors[si]);
        for (let sj = 0; sj < nodes.length; sj++) {
          if (results.length >= limit) break;
          if (!isVisible(nodes[sj])) continue;
          const st = cleanText(nodes[sj].textContent, 500);
          if (st.length >= 4 && !reviewNoiseRe.test(st)) {
            pushItem({
              id: st.slice(0, 64),
              author: '匿名买家',
              vipTag: '',
              date: '',
              sku: '',
              rating: '',
              content: st,
              appendContent: '',
              merchantReply: '',
              images: [],
            });
          }
        }
      }
    }

    return results;
  }

  /* ============================ 问大家结构化提取 ============================ */
  const qaHeadingRe = /^(问大家|商品问答|大家都在问|买前问问)(?:\s*[·•・(（]?\s*[\d万+]+\s*[)）]?)?$/;
  const qaNoiseRe = /^(问大家|商品问答|大家都在问|买前问问|查看全部|查看全部问答|查看全部问题|更多问答|全部问答|我要提问|自己提问|去提问|展开|收起|共\s*\d+\s*个?回答|全部\s*\d+\s*个?回答|\d+\s*个?回答)$/i;
  const answerCountRe = /(?:共|全部|查看)?\s*(\d+)\s*个?回答/;

  function findQaDialog() {
    const candidates = document.querySelectorAll(
      'dialog[open], [role="dialog"], [class*="Drawer" i], [class*="drawer" i], [class*="Modal" i], [class*="modal" i], [class*="Dialog" i], [class*="popup" i], [class*="AskAll" i]',
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const el = candidates[i];
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 180) continue;
      const txt = String(el.innerText || '');
      if (/问大家|商品问答|大家都在问|个回答/.test(txt) && txt.length >= 16) {
        return el;
      }
    }
    return null;
  }

  function findQaSection() {
    const allEls = document.querySelectorAll('h1,h2,h3,h4,div,span,p,a');
    let qaHead = null;
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (el.children.length > 3 || !isVisible(el)) continue;
      const ht = cleanText(el.textContent, 32);
      if (qaHeadingRe.test(ht)) {
        qaHead = el;
        break;
      }
    }
    if (!qaHead) return { head: null, section: null };
    let cur = qaHead.parentElement;
    let section = null;
    for (let up = 0; up < 6 && cur && cur !== document.body; up++) {
      const ct = String(cur.innerText || '');
      if (ct.length >= 14 && ct.length <= 12000 && !/图文详情/.test(ct)) {
        section = cur;
        if (ct.length >= 40) break;
      }
      cur = cur.parentElement;
    }
    return { head: qaHead, section: section || qaHead.parentElement };
  }

  function extractStructuredQa(root, limit) {
    if (!root) return [];
    const results = [];
    const byQuestion = new Map();

    function upsertQa(question, answers, answerCount, date) {
      const cleanQ = cleanText(question.replace(/^(?:问|Q)[:：]?\s*/, ''), 240);
      if (cleanQ.length < 3 || qaHeadingRe.test(cleanQ) || qaNoiseRe.test(cleanQ)) return;
      const existing = byQuestion.get(cleanQ);
      const mergedAnswers = existing ? [...existing.answers] : [];
      for (let i = 0; i < answers.length; i++) {
        const cleanA = cleanText(answers[i].replace(/^(?:答|A)[:：]?\s*/, ''), 360);
        if (cleanA.length >= 2 && !qaNoiseRe.test(cleanA) && mergedAnswers.indexOf(cleanA) === -1) {
          mergedAnswers.push(cleanA);
        }
      }
      const nextCount = Math.max(
        existing ? existing.answerCount : 0,
        Number(answerCount) || 0,
        mergedAnswers.length,
      );
      if (existing) {
        existing.answers = mergedAnswers;
        existing.answerCount = nextCount;
        if (!existing.date && date) existing.date = date;
      } else if (results.length < limit) {
        const entry = {
          id: cleanQ.slice(0, 64),
          question: cleanQ,
          answerCount: nextCount,
          answers: mergedAnswers,
          date: date || '',
        };
        byQuestion.set(cleanQ, entry);
        results.push(entry);
      }
    }

    // 路径 1：按结构化问答卡片提取
    const cardSelectors = [
      '[class*="AskAll" i] [class*="item" i]',
      '[class*="ask-item" i]',
      '[class*="Question--" i]',
      '[class*="question-item" i]',
      '[class*="qa-item" i]',
      '#askAnswer li',
    ];
    for (let si = 0; si < cardSelectors.length; si++) {
      const cards = root.querySelectorAll(cardSelectors[si]);
      for (let ci = 0; ci < cards.length; ci++) {
        if (results.length >= limit) break;
        const card = cards[ci];
        if (!isVisible(card)) continue;
        const lines = String(card.innerText || card.textContent || '')
          .split(/\r?\n+/)
          .map((l) => cleanText(l, 320))
          .filter(Boolean);
        if (!lines.length) continue;
        let q = '';
        let count = 0;
        let date = '';
        const answers = [];
        for (let li = 0; li < lines.length; li++) {
          const line = lines[li];
          const cm = line.match(answerCountRe);
          if (cm) {
            count = Math.max(count, Number(cm[1]) || 0);
            if (qaNoiseRe.test(line)) continue;
          }
          const dm = line.match(dateRe);
          if (dm && line.length <= 24) {
            date = dm[1];
            continue;
          }
          if (qaNoiseRe.test(line) || qaHeadingRe.test(line)) continue;
          if (/^[问Q]$/.test(line) && li + 1 < lines.length) {
            if (!q) q = lines[++li];
            continue;
          }
          if (/^[答A]$/.test(line) && li + 1 < lines.length) {
            answers.push(lines[++li]);
            continue;
          }
          if (!q) {
            q = line;
          } else {
            answers.push(line);
          }
        }
        if (q) upsertQa(q, answers, count, date);
      }
    }

    // 路径 2：纯文本流智能分块解析
    const lines = String(root.innerText || root.textContent || '')
      .split(/\r?\n+/)
      .map((l) => cleanText(l, 320))
      .filter(Boolean);
    let currentQ = '';
    let currentAnswers = [];
    let currentCount = 0;
    let currentDate = '';

    function flushCurrent() {
      if (currentQ) {
        upsertQa(currentQ, currentAnswers, currentCount, currentDate);
      }
      currentQ = '';
      currentAnswers = [];
      currentCount = 0;
      currentDate = '';
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const cm = line.match(answerCountRe);
      if (cm) {
        currentCount = Math.max(currentCount, Number(cm[1]) || 0);
        if (qaNoiseRe.test(line)) continue;
      }
      if (qaHeadingRe.test(line) || qaNoiseRe.test(line)) continue;
      if (/^[问Q]$/.test(line) && i + 1 < lines.length) {
        flushCurrent();
        currentQ = lines[++i];
        continue;
      }
      if (/^问[:：]/.test(line)) {
        flushCurrent();
        currentQ = line;
        continue;
      }
      if (/^[答A]$/.test(line) && i + 1 < lines.length) {
        if (currentQ) currentAnswers.push(lines[++i]);
        continue;
      }
      if (/^答[:：]/.test(line)) {
        if (currentQ) currentAnswers.push(line);
        continue;
      }
      const dm = line.match(dateRe);
      if (dm && line.length <= 24) {
        currentDate = dm[1];
        continue;
      }
      const looksQuestion =
        line.length >= 4
        && (/[？?]$/.test(line)
          || (!currentQ && /[？?]|吗|呢|怎么样|好不好|适合|能不能|会不会|多久|多大|尺寸|材质|色差|包邮|怎么用/.test(line)));
      if (looksQuestion) {
        flushCurrent();
        currentQ = line;
      } else if (currentQ && line.length >= 2) {
        currentAnswers.push(line);
      }
    }
    flushCurrent();

    return results;
  }

  function formatQaLine(item) {
    const head = `问：${item.question}`;
    if (!item.answers.length) {
      return item.answerCount > 0 ? `${head}（共 ${item.answerCount} 个回答）` : head;
    }
    return `${head}｜${item.answers.map((a) => `答：${a}`).join(' / ')}`;
  }

  /* ============================ 详情图滚屏采集 ============================ */
  function collectDetailImagesNow() {
    const isJd = location.hostname === 'item.jd.com' || location.hostname === 'item.yiyaojd.com';
    const mainImages = new Set();
    const mainSelectors = isJd
      ? ['#spec-n1 .image-area img, #spec-n1 img.main-img, #spec-img', '#spec-list img']
      : ['[class*="PicGallery"] img', '[class*="thumbnails"] img', '[class*="mainPic"] img', '#spec-list img', '#spec-img'];
    for (let i = 0; i < mainSelectors.length; i++) {
      const nodes = document.querySelectorAll(mainSelectors[i]);
      for (let j = 0; j < nodes.length; j++) {
        const src = absUrl(nodes[j].getAttribute('data-src') || nodes[j].currentSrc || nodes[j].getAttribute('src') || '');
        if (src) mainImages.add(src);
      }
    }

    const detailImages = [];
    const seen = new Set();
    function pushImg(src) {
      if (!src || mainImages.has(src) || seen.has(src) || detailImages.length >= 60) return;
      if (/avatar|icon|logo|badge|vip|tps-\d+-\d+\.png/i.test(src)) return;
      seen.add(src);
      detailImages.push(src);
    }

    const detailSelectors = isJd
      ? [':is(#detail-top, #detail-main, #detail-footer, #J-detail-content, #description) :is(img, .ssd-module), #detail .ssd-module, #detail .ssd-module img']
      : [
          '[class*="descV8"] img',
          '[class*="Desc--"] img',
          '[class*="detail-desc"] img',
          '[class*="RichText"] img',
          '#J-detail-content img',
          '#description img',
          '[id*="detail"] img',
        ];

    for (let di = 0; di < detailSelectors.length; di++) {
      const dNodes = document.querySelectorAll(detailSelectors[di]);
      for (let dj = 0; dj < dNodes.length; dj++) {
        const el = dNodes[dj];
        if (el.tagName !== 'IMG') {
          if (!isVisible(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 220 || rect.height < 120) continue;
          const bgs = window.getComputedStyle(el).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g);
          for (const bg of bgs) pushImg(absUrl(bg[1]));
          continue;
        }
        const src = absUrl(
          el.getAttribute('data-src')
            || el.getAttribute('data-ks-lazyload')
            || el.getAttribute('data-lazyload')
            || el.getAttribute('data-original')
            || el.currentSrc
            || el.getAttribute('src')
            || '',
        );
        const rect = el.getBoundingClientRect();
        const w = el.naturalWidth || el.width || rect.width || 0;
        const h = el.naturalHeight || el.height || rect.height || 0;
        if (src && (w === 0 || (w >= 200 && h >= 100))) {
          pushImg(src);
        }
      }
    }

    if (!isJd && detailImages.length < 3) {
      const allImgs = document.querySelectorAll('img');
      for (let i = 0; i < allImgs.length; i++) {
        const img = allImgs[i];
        const rect = img.getBoundingClientRect();
        const w = img.naturalWidth || rect.width || 0;
        const h = img.naturalHeight || rect.height || 0;
        if (w < 300 || h < 180) continue;
        const src = absUrl(
          img.getAttribute('data-src')
            || img.getAttribute('data-ks-lazyload')
            || img.currentSrc
            || img.getAttribute('src')
            || '',
        );
        pushImg(src);
      }
    }

    return detailImages;
  }

  return {
    collectFeedback(kind, action, limit) {
      const maxCount = Math.max(10, Math.min(200, Number(limit) || 120));
      if (kind === 'reviews') {
        const totalHint = parseCountHint([
          /^(?:用户评价|宝贝评价|商品评价|买家评价|累计评价)\s*[·•・(（]?\s*(\d+(?:\.\d+)?)\s*([万wW])?\+?\s*[)）]?$/,
        ]);
        const dialog = findReviewDialog();
        const reviews = extractStructuredReviews(dialog || document.body, maxCount);
        const lines = reviews.map(formatReviewLine);
        let moved = false;

        if (action === 'open') {
          if (!dialog) {
            const anchor = document.querySelector('[class*="Comments--" i], [class*="Comment--" i], #reviews, #comment, [id*="rate" i]');
            if (anchor) {
              try { anchor.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch {}
            }
            moved = clickControlByPattern(
              document,
              /^(查看全部评价|全部评价|查看更多评价|查看全部评论|全部评论|查看全部\s*\d+\+?\s*条?评价)$/,
              null,
            );
            if (!moved) {
              moved = clickControlByPattern(
                document,
                /^(用户评价|宝贝评价|商品评价|累计评价)(?:\s*[·•・(（]?\s*[\d万+]+\s*[)）]?)?$/,
                null,
              );
            }
          } else {
            moved = true;
          }
        } else if (action === 'next') {
          if (dialog) {
            const box = findScrollableContainer(dialog);
            moved = scrollBoxDown(box);
            if (!moved) {
              moved = clickControlByPattern(dialog, /^(下一页|下一批|加载更多|查看更多|查看更多评价|>|›)$/, null);
            }
          } else {
            moved = clickControlByPattern(document, /^(查看全部评价|全部评价|查看更多评价|下一页|加载更多)$/, null);
            if (!moved) {
              const beforeY = window.scrollY;
              window.scrollBy(0, Math.max(600, Math.round(window.innerHeight * 0.85)));
              moved = window.scrollY > beforeY + 10;
            }
          }
        }

        return {
          clicked: moved,
          totalHint,
          items: lines,
          reviews,
          qa: [],
        };
      }

      // kind === 'qa'
      const totalHint = parseCountHint([
        /^(?:问大家|商品问答|大家都在问|买前问问)\s*[·•・(（]?\s*(\d+(?:\.\d+)?)\s*([万wW])?\+?\s*[)）]?$/,
      ]);
      const dialog = findQaDialog();
      const located = findQaSection();
      const qa = extractStructuredQa(dialog || located.section, maxCount);
      const lines = qa.map(formatQaLine);
      let moved = false;

      if (action === 'open') {
        if (dialog) {
          moved = true;
        } else if (located.section) {
          try { located.head?.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch {}
          moved = clickControlByPattern(
            located.section,
            /^(查看全部|查看全部问答|查看全部问题|更多问答|全部问答|查看更多\s*\d*\s*个?问题)$/,
            /我要提问|去提问|自己提问/,
          );
          if (!moved && located.head) {
            // 若未找到独立「查看全部」按钮，尝试点击标题区或滚入视图触发懒加载
            moved = clickControlByPattern(
              document,
              /^(问大家|商品问答|大家都在问)(?:\s*[·•・(（]?\s*[\d万+]+\s*[)）]?)?$/,
              /我要提问|去提问/,
            );
          }
        } else {
          // 问大家区块尚未在视口挂载，主动向下滚动页面中段以触发组件挂载
          const docH = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
          const targetY = Math.min(docH, Math.max(window.scrollY + 700, Math.round(docH * 0.35)));
          const beforeY = window.scrollY;
          window.scrollTo(0, targetY);
          moved = window.scrollY !== beforeY;
        }
      } else if (action === 'next') {
        if (dialog) {
          const box = findScrollableContainer(dialog);
          moved = scrollBoxDown(box);
          if (!moved) {
            moved = clickControlByPattern(dialog, /^(下一页|加载更多|查看更多|查看更多问答|>|›)$/, /我要提问|去提问/);
          }
        } else if (located.section) {
          moved = clickControlByPattern(
            located.section,
            /^(查看全部|查看全部问答|查看全部问题|更多问答|全部问答|查看更多|下一页)$/,
            /我要提问|去提问|自己提问/,
          );
        } else {
          const beforeY = window.scrollY;
          window.scrollBy(0, Math.max(650, Math.round(window.innerHeight * 0.85)));
          moved = window.scrollY > beforeY + 10;
        }
      }

      return {
        clicked: moved,
        totalHint,
        items: lines,
        reviews: [],
        qa,
      };
    },

    collectDetailStep(action, restoreY, taobaoImageReader) {
      const readDetailImages = taobaoImageReader.isProductPage
        ? () => taobaoImageReader.read().detailImages
        : collectDetailImagesNow;
      if (action === 'restore') {
        if (typeof restoreY === 'number' && Number.isFinite(restoreY)) {
          window.scrollTo(0, Math.max(0, restoreY));
        }
        return {
          images: readDetailImages(),
          scrollY: window.scrollY,
          atBottom: true,
          initialY: window.scrollY,
        };
      }

      const initialY = window.scrollY;
      if (action === 'init') {
        // 京东先切到「商品详情」标签；淘宝/天猫尝试滚到图文详情标题
        if (/^(item\.jd\.com|item\.yiyaojd\.com)$/.test(location.hostname)) {
          clickControlByPattern(document, /^商品详情$/, null);
        } else {
          const anchor = taobaoImageReader.isProductPage
            ? taobaoImageReader.detailAnchor()
            : document.querySelector('[class*="descV8"], [class*="Desc--"], #J-detail-content, #description');
          if (anchor && typeof anchor.scrollIntoView === 'function') {
            try { anchor.scrollIntoView({ behavior: 'instant', block: 'start' }); } catch {}
          } else {
            clickControlByPattern(document, /^(图文详情|宝贝详情|商品详情)$/, null);
          }
        }
      } else if (action === 'step') {
        const step = Math.max(760, Math.round(window.innerHeight * 1.15));
        window.scrollBy(0, step);
      }

      const maxScrollY = Math.max(
        0,
        Math.max(document.body.scrollHeight, document.documentElement.scrollHeight) - window.innerHeight,
      );
      const atBottom = window.scrollY >= maxScrollY - 32;
      return {
        images: readDetailImages(),
        scrollY: window.scrollY,
        atBottom,
        initialY,
      };
    },
  };
})()
