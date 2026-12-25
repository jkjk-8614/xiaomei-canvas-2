(() => {
  const jdFeedbackSections = {
    reviews: {
      selector: '#comment-root, #comment',
      list: '[class*="_rateListContainer_"], #rateList',
      loading: '.comment-ske',
      heading: /买家评价|用户评价|商品评价|全部评价|追评|差评/,
      openLabel: /^(?:全部评价|查看全部评价|查看更多评价|全部评论|查看全部评论)$/,
    },
    qa: {
      selector: '#answers-root, #askAnswer',
      loading: '.answers-ske',
      heading: /问大家|商品问答|全部问答|\d+\s*个?回答/,
      openLabel: /^(?:查看全部|全部问答|查看全部问答|查看更多\s*\d+\s*个?回答)$/,
    },
  };

  function jdVisible(el) {
    if (!el || !el.getClientRects().length || el.closest('[aria-hidden="true"]')) return false;
    const style = getComputedStyle(el);
    return style.visibility === 'visible' && style.opacity !== '0';
  }

  function jdFeedbackText(el, limit = 400) {
    return jdVisible(el) ? el.innerText.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  }

  function jdAbsUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let s = raw.trim();
    if (!s || s.startsWith('data:') || /\.svg(\?|$)/i.test(s)) return '';
    if (s.startsWith('//')) s = location.protocol + s;
    try {
      const u = new URL(s, document.baseURI || location.href);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch {
      return '';
    }
  }

  function jdFeedbackDialog(kind) {
    const listSelector = jdFeedbackSections[kind].list;
    if (listSelector) {
      const list = [...document.querySelectorAll(listSelector)].find(jdVisible);
      if (list) return list;
    }
    const dialogs = document.querySelectorAll('dialog[open], [role="dialog"], [class*="drawer" i], [class*="modal" i], [class*="popup" i]');
    for (let index = dialogs.length - 1; index >= 0; index--) {
      const dialog = dialogs[index];
      if (!jdVisible(dialog)) continue;
      const rect = dialog.getBoundingClientRect();
      if (rect.width < 240 || rect.height < 180 || rect.right <= 0 || rect.left >= innerWidth) continue;
      if (rect.bottom > 0 && rect.top < innerHeight && jdFeedbackSections[kind].heading.test(dialog.innerText)) return dialog;
    }
    return null;
  }

  function readJdFeedback(kind, roots, limit) {
    const items = new Set();
    const reviews = [];
    const seenReview = new Set();
    const qa = [];
    const seenQa = new Set();

    for (const root of roots) {
      if (!root) continue;
      if (kind === 'reviews') {
        const modernCards = root.querySelectorAll('.jdc-pc-rate-card');
        const cards = modernCards.length ? modernCards : root.querySelectorAll(
          '[class*="_listItem_"]:has(.jdc-pc-rate-card-main-desc), .list > .item, .comment-item, [class*="commentItem" i]',
        );
        for (const card of cards) {
          if (!jdVisible(card)) continue;
          const bodyEl = card.querySelector('.jdc-pc-rate-card-main-desc, .info, .comment-con, .comment-content, [class*="commentContent" i], [class*="review-content" i]');
          const content = jdFeedbackText(bodyEl, 600);
          if (!content || content.length < 2 || /^(?:此用户没有填写评价|系统默认好评)[。.]?$/.test(content)) continue;
          const author = jdFeedbackText(card.querySelector('.jdc-pc-rate-card-nick, .user-info, .name, .user-name, [class*="userName" i]'), 32) || '京东买家';
          const date = jdFeedbackText(card.querySelector('.date, .time, .order-info span:last-child, [class*="date" i]'), 24);
          const sku = jdFeedbackText(card.querySelector('.sku, .order-info, [class*="sku" i]'), 72);
          const appendContent = jdFeedbackText(card.querySelector('.append-comment, [class*="append" i]'), 400);
          const merchantReply = jdFeedbackText(card.querySelector('.reply-con, .recomment-con, [class*="reply" i]'), 400);
          const images = [];
          for (const img of card.querySelectorAll('[class*="jdc-pc-rate-card-main"] img, .pic-list img, .img-list img, [class*="pic" i] img, [class*="image" i] img')) {
            if (!jdVisible(img) || img.closest('[class*="avatar" i], [class*="icon" i]')) continue;
            const src = jdAbsUrl(img.getAttribute('data-origin') || img.getAttribute('data-src') || img.currentSrc || img.getAttribute('src'));
            if (src && !images.includes(src)) images.push(src);
            if (images.length >= 9) break;
          }
          const key = `${date}|${content.slice(0, 80)}`;
          if (!seenReview.has(key)) {
            seenReview.add(key);
            reviews.push({
              id: key,
              author,
              vipTag: /PLUS/i.test(card.innerText || '') ? 'PLUS' : '',
              date,
              sku,
              rating: '',
              content,
              appendContent,
              merchantReply,
              images,
            });
            items.add(date ? `[${date}${sku ? ' · ' + sku : ''}] ${content}` : content);
          }
          if (reviews.length >= limit) return { items: [...items], reviews, qa };
        }

        if (reviews.length === 0) {
          const bodies = root.querySelectorAll('.list > .item > .info, .info.text-ellipsis-2, .comment-con, .comment-content, [class*="commentContent" i], [class*="review-content" i], [data-hook="review-body"]');
          for (const body of bodies) {
            const text = jdFeedbackText(body, 600);
            if (text.length >= 2 && !/^(?:此用户没有填写评价|系统默认好评)[。.]?$/.test(text)) {
              items.add(text);
              if (!seenReview.has(text.slice(0, 80))) {
                seenReview.add(text.slice(0, 80));
                reviews.push({
                  id: text.slice(0, 64),
                  author: '京东买家',
                  vipTag: '',
                  date: '',
                  sku: '',
                  rating: '',
                  content: text,
                  appendContent: '',
                  merchantReply: '',
                  images: [],
                });
              }
            }
            if (items.size >= limit) return { items: [...items], reviews, qa };
          }
        }
        continue;
      }

      const cards = root.querySelectorAll('.list > .item, .question-item, [class*="qa-item" i], [class*="questionItem" i], #askAnswer li');
      for (const card of cards) {
        const question = jdFeedbackText(card.querySelector('.problem .text, .question-text, [class*="questionContent" i]'), 200);
        if (!question) continue;
        const answers = new Set();
        for (const answer of card.querySelectorAll('.answers-user .text, .answer-text, [class*="answerContent" i]')) {
          const text = jdFeedbackText(answer, 320);
          if (text) answers.add(text);
        }
        const ansList = [...answers];
        items.add(['问：' + question, ...ansList.map(text => '答：' + text)].join('｜'));
        if (!seenQa.has(question)) {
          seenQa.add(question);
          qa.push({
            id: question.slice(0, 64),
            question,
            answerCount: ansList.length,
            answers: ansList,
            date: '',
          });
        }
        if (items.size >= limit) return { items: [...items], reviews, qa };
      }
    }
    return { items: [...items], reviews, qa };
  }

  function scrollJdFeedbackDialog(dialog) {
    for (const list of [dialog, ...dialog.querySelectorAll('div, section, ul')]) {
      if (!jdVisible(list) || !/^(auto|scroll)$/.test(getComputedStyle(list).overflowY)) continue;
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 20) continue;
      list.scrollTop += Math.max(240, list.clientHeight * 0.85);
      return true;
    }
    return false;
  }

  return function collectJdFeedback(kind, action, limit) {
    const config = jdFeedbackSections[kind];
    const section = document.querySelector(config.selector);
    const dialog = jdFeedbackDialog(kind);
    const parsed = readJdFeedback(kind, [dialog || section], limit);
    if (action === 'read') return { clicked: false, totalHint: null, ...parsed };
    if (dialog) return { clicked: scrollJdFeedbackDialog(dialog), totalHint: null, ...parsed };
    if (action === 'scroll') return { clicked: false, totalHint: null, ...parsed };

    const target = section || document.querySelector(config.loading);
    target?.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'nearest' });
    const controls = section?.querySelectorAll('.all-btn, .has-more, button, a, [role="button"]') ?? [];
    const buttons = [...controls].filter(control => config.openLabel.test(jdFeedbackText(control, 28)));
    const button = buttons.find(control => control.classList.contains('all-btn')) ?? buttons[0];
    button?.click();
    if (button && kind === 'reviews') return { clicked: true, totalHint: null, items: [], reviews: [], qa: [] };
    return { clicked: Boolean(button), totalHint: null, ...parsed };
  };
})();
