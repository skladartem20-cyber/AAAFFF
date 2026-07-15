// Гость: вход по телефону, компактная история (аккордеон), «О сервисе».
// Гость НЕ видит имя мастера.

(async function () {
  await HL.loadPublicSettings();
  const S = HL.settings;
  if (S.lounge_name) HL.el('#lounge-name').textContent = S.lounge_name;
  if (S.guest_welcome_title) HL.el('#welcome-title').textContent = S.guest_welcome_title;
  if (S.guest_welcome_subtitle) HL.el('#welcome-subtitle').textContent = S.guest_welcome_subtitle;

  HL.el('#about-btn').onclick = showAbout;
  let ratingTimer = null;

  try { showProfile(await HL.api('/api/guest/me')); } catch (_) {}

  const phoneForm = HL.el('#phone-form');
  const nameForm = HL.el('#name-form');
  const phoneInput = HL.el('#phone');
  const nameInput = HL.el('#name');

  // Префикс «+7 » стоит по умолчанию и защищён от удаления.
  const PHONE_PREFIX = '+7 ';
  function ensurePrefix() {
    if (!phoneInput.value.startsWith('+7')) {
      phoneInput.value = PHONE_PREFIX + phoneInput.value.replace(/^\+?7?/, '').replace(/^\s+/, '');
    }
  }
  phoneInput.addEventListener('focus', () => {
    if (!phoneInput.value.trim() || phoneInput.value.trim() === '+7') {
      phoneInput.value = PHONE_PREFIX;
    }
    // Каретка после префикса
    requestAnimationFrame(() => {
      const pos = phoneInput.value.length;
      try { phoneInput.setSelectionRange(pos, pos); } catch (_) {}
    });
  });
  phoneInput.addEventListener('input', ensurePrefix);
  phoneInput.addEventListener('keydown', (e) => {
    // Не даём стереть префикс backspace/delete в его зоне
    const pos = phoneInput.selectionStart || 0;
    if ((e.key === 'Backspace' && pos <= PHONE_PREFIX.length && phoneInput.selectionStart === phoneInput.selectionEnd)
        || (e.key === 'Delete' && pos < PHONE_PREFIX.length)) {
      e.preventDefault();
    }
  });

  phoneForm.onsubmit = async (e) => {
    e.preventDefault();
    const btn = HL.el('#phone-btn');
    btn.disabled = true;
    try {
      const r = await HL.api('/api/guest/identify', {
        method: 'POST', body: { phone: phoneInput.value.trim() },
      });
      if (r && r.need_name) {
        // И для новых, и для вернувшихся гостей: просим имя (оно = пароль).
        phoneForm.classList.add('hidden');
        nameForm.classList.remove('hidden');
        setTimeout(() => nameInput.focus(), 50);
      } else {
        showProfile(await HL.api('/api/guest/me'));
      }
    } catch (err) { HL.err(err.message); }
    finally { btn.disabled = false; }
  };

  nameForm.onsubmit = async (e) => {
    e.preventDefault();
    const btn = HL.el('#name-btn');
    btn.disabled = true;
    try {
      await HL.api('/api/guest/identify', {
        method: 'POST',
        body: { phone: phoneInput.value.trim(), name: nameInput.value.trim() },
      });
      showProfile(await HL.api('/api/guest/me'));
    } catch (err) {
      // Имя не совпало с номером — остаёмся на вводе имени, показываем подсказку.
      HL.err(err.message);
      nameInput.focus();
      nameInput.select();
    }
    finally { btn.disabled = false; }
  };

  function showProfile(data) {
    HL.el('#welcome-card').classList.add('hidden');
    const root = HL.el('#profile');
    root.classList.remove('hidden');
    root.innerHTML = '';

    const active = data.active_visit_id
      ? data.visits.find(v => v.id === data.active_visit_id) : null;

    const header = HL.h('div', { class: 'card' }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('div', { style: { minWidth: 0 } }, [
          HL.h('h1', { class: 'gradient-text', style: { margin: 0, fontSize: '24px' } },
            data.guest.nickname),
          HL.h('div', { class: 'dim', style: { fontSize: '13px', marginTop: '2px' } },
            data.guest.phone),
        ]),
        HL.h('button', {
          class: 'btn ghost small',
          onClick: async () => {
            await HL.api('/api/guest/logout', { method: 'POST' });
            location.reload();
          },
        }, 'Выйти'),
      ]),
    ]);
    if (active && active.table_number) {
      header.appendChild(HL.h('div', { style: { marginTop: '12px' } }, [
        HL.h('div', { class: 'table-chip' },
          `🪑 Стол №${active.table_number} · с ${HL.fmtTimeOnlyInTz(active.scanned_at)}`),
      ]));
    }
    root.appendChild(header);

    if (data.visits.length) {
      const rated = data.visits.filter(v => v.rating);
      const avg = rated.length
        ? (rated.reduce((a, v) => a + v.rating, 0) / rated.length).toFixed(1) : '—';
      const favs = data.visits.filter(v => v.is_favorite).length;
      root.appendChild(HL.h('div', { class: 'grid cols-3', style: { marginTop: '12px' } }, [
        miniStat(data.visits.length, 'визитов'),
        miniStat(avg, 'ср. оценка'),
        miniStat(favs, '♥ любимых'),
      ]));
    }

    root.appendChild(HL.h('h2', { style: { margin: '18px 0 10px', fontSize: '17px' } },
      S.guest_history_title || 'Ваши кальяны'));

    if (!data.visits.length) {
      root.appendChild(HL.h('div', { class: 'card' }, [
        HL.h('p', { class: 'muted center', style: { margin: 0 } },
          S.guest_empty_history || 'У вас пока нет посещений.'),
      ]));
      return;
    }

    for (const v of data.visits) {
      root.appendChild(renderCompactVisit(v, v.id === data.active_visit_id));
    }
    scheduleRating(active);
  }

  function miniStat(value, label) {
    return HL.h('div', { class: 'ministat' }, [
      HL.h('div', { class: 'mv' }, String(value)),
      HL.h('div', { class: 'ml' }, label),
    ]);
  }

  function renderCompactVisit(v, isActive) {
    const wrap = HL.h('div', {
      class: 'visit-acc' + (isActive ? ' active' : ''), 'data-id': v.id,
    });
    const hookahs = v.hookahs && v.hookahs.length
      ? v.hookahs
      : (v.mix && v.mix.length ? [{ mix: v.mix, served_at: v.served_at }] : []);

    const shortMix = hookahs.length
      ? hookahs[0].mix.map(p => p.name).join(' + ')
        + (hookahs.length > 1 ? ` +${hookahs.length - 1} ещё` : '')
      : 'микс не записан';

    const head = HL.h('div', { class: 'acc-head' }, [
      HL.h('div', { style: { minWidth: 0, flex: 1 } }, [
        HL.h('div', { class: 'acc-date' }, [
          HL.fmtDateShort(v.visit_date),
          v.table_number ? HL.h('span', { class: 'dim' }, ' · №' + v.table_number) : null,
        ]),
        HL.h('div', { class: 'acc-mix' }, shortMix),
      ]),
      HL.h('div', { class: 'acc-right' }, [
        hookahs.length > 1 ? HL.h('span', { class: 'badge small' }, '×' + hookahs.length) : null,
        v.is_favorite ? HL.h('span', { class: 'acc-heart' }, '♥') : null,
        v.rating ? HL.h('span', { class: 'acc-rating' }, '★' + v.rating) : null,
        HL.h('span', { class: 'acc-chevron' }, '›'),
      ]),
    ]);

    const body = HL.h('div', { class: 'acc-body' });
    head.onclick = () => {
      const open = wrap.classList.toggle('open');
      if (open && !body.dataset.built) {
        buildBody(body, v, wrap, hookahs);
        body.dataset.built = '1';
      }
    };
    wrap.appendChild(head);
    wrap.appendChild(body);

    if (isActive) {
      wrap.classList.add('open');
      buildBody(body, v, wrap, hookahs);
      body.dataset.built = '1';
    }
    return wrap;
  }

  function buildBody(body, v, wrap, hookahs) {
    body.innerHTML = '';

    // Каждый кальян отдельно, со своим временем подачи
    if (hookahs.length) {
      hookahs.forEach((h, i) => {
        const block = HL.h('div', { class: hookahs.length > 1 ? 'g-hookah' : '' });
        if (hookahs.length > 1) {
          block.appendChild(HL.h('div', { class: 'g-hookah-head' }, [
            HL.h('span', { class: 'g-hookah-num' }, 'Кальян ' + (i + 1)),
            h.served_at ? HL.h('span', {}, '🕐 ' + HL.fmtTimeOnlyInTz(h.served_at)) : null,
          ]));
        }
        const list = HL.h('div', { class: 'mix-list' });
        for (const p of h.mix) {
          list.appendChild(HL.h('div', { class: 'mix-row' }, [
            HL.h('span', { class: 'mix-percent' }, p.percent + '%'),
            HL.h('div', {}, [
              HL.h('div', {}, p.name),
              HL.h('div', { class: 'mix-brand' }, p.brand),
            ]),
          ]));
        }
        block.appendChild(list);
        body.appendChild(block);
      });
    }

    body.appendChild(HL.h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '8px' } },
      HL.fmtDateTimeInTz(v.visit_date)));

    body.appendChild(HL.h('div', { class: 'row', style: { marginTop: '10px' } }, [
      HL.h('span', { class: 'dim', style: { fontSize: '13px' } }, 'Оценка:'),
      HL.renderStars(v.rating, async (val) => {
        try {
          await HL.api(`/api/guest/visits/${v.id}/rate`, { method: 'POST', body: { rating: val } });
          v.rating = val;
          body.querySelectorAll('.stars button').forEach((b, i) => b.classList.toggle('active', i < val));
          const badge = wrap.querySelector('.acc-rating');
          if (badge) badge.textContent = '★' + val;
          else wrap.querySelector('.acc-right').insertBefore(
            HL.h('span', { class: 'acc-rating' }, '★' + val),
            wrap.querySelector('.acc-chevron'));
          sessionStorage.setItem('rated-' + v.id, '1');
          HL.ok('Спасибо!');
        } catch (e) { HL.err(e.message); }
      }),
    ]));

    const heart = HL.h('button', {
      type: 'button', class: 'heart-btn' + (v.is_favorite ? ' on' : ''),
      style: { marginTop: '10px' },
    }, v.is_favorite ? '♥ Любимый' : '♡ В избранное');
    heart.onclick = async () => {
      const next = !v.is_favorite;
      try {
        await HL.api(`/api/guest/visits/${v.id}/favorite`, {
          method: 'POST', body: { is_favorite: next },
        });
        v.is_favorite = next;
        heart.classList.toggle('on', next);
        heart.textContent = next ? '♥ Любимый' : '♡ В избранное';
        const hh = wrap.querySelector('.acc-heart');
        if (next && !hh) {
          wrap.querySelector('.acc-right').insertBefore(
            HL.h('span', { class: 'acc-heart' }, '♥'),
            wrap.querySelector('.acc-right').firstChild);
        } else if (!next && hh) hh.remove();
      } catch (e) { HL.err(e.message); }
    };
    body.appendChild(heart);

    const ta = HL.h('textarea', {
      class: 'input', placeholder: 'Ваш комментарий…', maxlength: 1000,
      style: { marginTop: '10px', minHeight: '60px' },
    });
    ta.value = v.comment || '';
    let t;
    ta.oninput = () => {
      clearTimeout(t);
      t = setTimeout(() => HL.api(`/api/guest/visits/${v.id}/comment`, {
        method: 'POST', body: { comment: ta.value },
      }).catch(e => HL.err(e.message)), 700);
    };
    body.appendChild(ta);
  }

  function scheduleRating(active) {
    if (ratingTimer) clearTimeout(ratingTimer);
    if (!active || !active.scanned_at || active.rating) return;
    if (sessionStorage.getItem('rated-' + active.id)) return;
    if (sessionStorage.getItem('dismissed-' + active.id)) return;

    const need = parseInt(S.rating_prompt_minutes || '20', 10);
    const mins = HL.minutesAgo(active.scanned_at) || 0;
    if (mins >= need) showRatingModal(active);
    else ratingTimer = setTimeout(() => showRatingModal(active), (need - mins) * 60000 + 1000);
  }

  function showRatingModal(visit) {
    if (sessionStorage.getItem('rated-' + visit.id)) return;
    const back = HL.h('div', { class: 'modal-back show' });
    back.appendChild(HL.h('div', { class: 'modal' }, [
      HL.h('h2', { class: 'gradient-text', style: { marginTop: 0 } }, 'Как вам кальян?'),
      HL.h('p', { class: 'muted' },
        `Стол №${visit.table_number || '—'}. Ваша оценка помогает нам стать лучше.`),
      HL.renderStars(0, async (val) => {
        try {
          await HL.api(`/api/guest/visits/${visit.id}/rate`, {
            method: 'POST', body: { rating: val },
          });
          sessionStorage.setItem('rated-' + visit.id, '1');
          HL.ok('Спасибо!');
          back.remove();
          location.reload();
        } catch (e) { HL.err(e.message); }
      }),
      HL.h('button', {
        class: 'btn ghost small', type: 'button', style: { marginTop: '16px' },
        onClick: () => {
          sessionStorage.setItem('dismissed-' + visit.id, '1');
          back.remove();
        },
      }, 'Позже'),
    ]));
    document.body.appendChild(back);
  }

  function showAbout() {
    const name = S.lounge_name || 'Aroma Friends';
    const back = HL.h('div', { class: 'modal-back show' });
    back.appendChild(HL.h('div', { class: 'modal', style: { maxWidth: '480px' } }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { class: 'gradient-text', style: { margin: 0 } }, name),
        HL.h('button', { class: 'btn ghost small', type: 'button', onClick: () => back.remove() }, '×'),
      ]),
      HL.h('div', { class: 'help-body' }, [
        HL.h('p', {}, `Рады видеть вас в ${name}! Это ваш личный кабинет — здесь хранится история всех ваших кальянов.`),
        HL.h('h3', {}, '📱 Как это работает'),
        HL.h('ol', {}, [
          HL.h('li', {}, 'Садитесь за столик и сканируете QR-код на нём.'),
          HL.h('li', {}, 'Вводите номер телефона — и всё, вы в кабинете. Никаких паролей.'),
          HL.h('li', {}, 'Кальянный мастер видит, что вы пришли, и подходит к вам.'),
          HL.h('li', {}, 'После того как вам сделают кальян, его состав появится в истории.'),
        ]),
        HL.h('h3', {}, '🌿 Зачем это нужно вам'),
        HL.h('ul', {}, [
          HL.h('li', {}, [HL.h('b', {}, 'Не нужно вспоминать'), ' — все ваши миксы сохраняются с датами. Понравился вкус? Просто покажите мастеру эту историю, и он повторит.']),
          HL.h('li', {}, [HL.h('b', {}, '♥ Избранное'), ' — отмечайте сердечком те кальяны, которые зашли особенно.']),
          HL.h('li', {}, [HL.h('b', {}, '★ Оценки'), ' — ставьте звёзды и пишите комментарии. Мы читаем и становимся лучше.']),
        ]),
        HL.h('h3', {}, '🔒 Приватность'),
        HL.h('p', {}, 'Вы видите только свою историю. Никто из других гостей не увидит ваши данные. Мы храним только номер телефона, имя и историю кальянов — ничего лишнего.'),
        HL.h('h3', {}, '❓ Удалили куки?'),
        HL.h('p', {}, 'Просто введите свой номер снова — вся история на месте. Номер телефона это ваш ключ.'),
      ]),
      HL.h('button', {
        class: 'btn full', type: 'button', style: { marginTop: '12px' },
        onClick: () => back.remove(),
      }, 'Понятно'),
    ]));
    document.body.appendChild(back);
  }
})();
