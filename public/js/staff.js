// Панель кальянного мастера: схема зала, история смены, гости.

(async function () {
  await HL.loadPublicSettings();
  HL.el('#lounge-name').textContent = HL.settings.lounge_name || 'Aroma Friends';

  const PCT = [5, 10, 25, 50, 70];

  let currentStaff = null, brands = [], floorTables = [], floorBar = null;
  let boardMap = new Map(), gameLimitMin = 90;
  let boardTimer = null, clockTimer = null, tickTimer = null;

  try {
    const me = await HL.api('/api/staff/me');
    currentStaff = me.staff;
    enterWorkMode();
  } catch (_) { renderLogin(); }

  HL.el('#logout-btn').onclick = async () => {
    await HL.api('/api/staff/logout', { method: 'POST' });
    location.reload();
  };
  HL.el('#help-btn').onclick = showHelp;

  // ---------- Вход ----------
  async function renderLogin() {
    HL.el('#login-view').classList.remove('hidden');
    ['#work-view', '#guest-view', '#logout-btn', '#user-chip', '#clock-wrap', '#help-btn']
      .forEach(s => HL.el(s).classList.add('hidden'));

    const list = HL.el('#masters-list');
    list.innerHTML = '';
    let masters = [];
    try { masters = await HL.api('/api/staff/masters'); } catch {}
    if (!masters.length) {
      list.appendChild(HL.h('div', { class: 'muted center' },
        'Мастеров нет. Попросите администратора добавить вас.'));
      return;
    }
    for (const m of masters) {
      const b = HL.h('button', {
        type: 'button', class: 'btn alt full',
        style: { padding: '16px', justifyContent: 'flex-start', fontSize: '16px' },
      }, [m.name]);
      b.onclick = () => askPassword(m);
      list.appendChild(b);
    }
  }

  async function askPassword(master) {
    try {
      const r = await HL.api('/api/staff/login-master', { method: 'POST', body: { id: master.id } });
      currentStaff = r.staff; enterWorkMode();
    } catch {
      const back = HL.el('#pwd-modal');
      HL.el('#pwd-title').textContent = master.name;
      const inp = HL.el('#pwd-input');
      inp.value = '';
      back.classList.add('show');
      setTimeout(() => inp.focus(), 50);
      const close = () => back.classList.remove('show');
      HL.el('#pwd-cancel').onclick = close;
      HL.el('#pwd-ok').onclick = async () => {
        try {
          const r = await HL.api('/api/staff/login-master', {
            method: 'POST', body: { id: master.id, password: inp.value },
          });
          currentStaff = r.staff; close(); enterWorkMode();
        } catch (e) { HL.err(e.message); }
      };
      inp.onkeydown = e => { if (e.key === 'Enter') HL.el('#pwd-ok').click(); };
    }
  }

  // ---------- Рабочий режим ----------
  async function enterWorkMode() {
    HL.el('#login-view').classList.add('hidden');
    ['#work-view', '#logout-btn', '#clock-wrap', '#help-btn']
      .forEach(s => HL.el(s).classList.remove('hidden'));
    const chip = HL.el('#user-chip');
    chip.textContent = currentStaff.name;
    chip.classList.remove('hidden');
    HL.el('#my-shift-chip').textContent = '👤 ' + currentStaff.name;

    try { brands = await HL.api('/api/tobacco/brands'); } catch { brands = []; }
    try {
      const f = await HL.api('/api/staff/floor');
      floorTables = f.tables || [];
      floorBar = f.bar || null;
    } catch { floorTables = []; floorBar = null; }

    setupTabs(); startClock(); startTick(); setupSearch(); setupHistory();
    await loadBoard();
    if (boardTimer) clearInterval(boardTimer);
    boardTimer = setInterval(loadBoard, 12000);
  }

  function setupTabs() {
    document.querySelectorAll('[data-stab]').forEach(tab => {
      tab.onclick = () => {
        document.querySelectorAll('[data-stab]').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        ['floor', 'history', 'guests'].forEach(n => {
          HL.el('#stab-' + n).classList.toggle('hidden', n !== tab.dataset.stab);
        });
        if (tab.dataset.stab === 'history') loadHistory();
        if (tab.dataset.stab === 'guests' && !HL.el('#guests-list').children.length) loadGuests('');
      };
    });
  }

  function startClock() {
    if (clockTimer) clearInterval(clockTimer);
    const el = HL.el('#clock');
    const tz = HL.settings.timezone || 'Asia/Vladivostok';
    const t = () => { el.textContent = HL.fmtTimeInTz(new Date(), tz); };
    t(); clockTimer = setInterval(t, 1000);
  }

  function startTick() {
    if (tickTimer) clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      document.querySelectorAll('.tbl[data-served]').forEach(el => {
        const iso = el.getAttribute('data-served');
        const t = el.querySelector('.tbl-timer');
        if (t) t.textContent = fmtElapsed(iso);   // общее время сессии
        // Лимит игрового стола отсчитывается от ПОСЛЕДНЕГО кальяна
        if (el.classList.contains('game')) {
          const lastIso = el.getAttribute('data-last') || iso;
          const m = elapsedMin(lastIso);
          el.classList.toggle('game-over', m >= gameLimitMin);
          el.classList.toggle('game-warn', m >= gameLimitMin - 10 && m < gameLimitMin);
        }
      });
    }, 1000);
  }

  function toDate(s) {
    if (!s) return null;
    const d = s.includes('T') ? new Date(s) : new Date(s.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? null : d;
  }
  function elapsedMin(iso) {
    const d = toDate(iso); if (!d) return 0;
    return Math.floor((Date.now() - d.getTime()) / 60000);
  }
  function fmtElapsed(iso) {
    const d = toDate(iso); if (!d) return '00:00';
    const sec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const p = n => String(n).padStart(2, '0');
    return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
  }

  // ---------- Схема зала ----------
  async function loadBoard() {
    let data;
    try { data = await HL.api('/api/staff/today-board'); } catch { return; }
    gameLimitMin = data.game_limit_minutes || 90;
    boardMap = new Map();
    for (const it of data.board) boardMap.set(it.table_number, it);
    renderFloor();
  }

  function renderFloor() {
    const floor = HL.el('#floor');
    floor.innerHTML = '';

    // Барная стойка
    if (floorBar && floorBar.enabled) {
      floor.appendChild(makeBarEl(floorBar));
    }

    if (!floorTables.length) {
      floor.appendChild(HL.h('div', { class: 'muted center', style: { padding: '40px' } },
        'Схема зала не настроена. Попросите администратора расставить столы.'));
      return;
    }

    for (const t of floorTables) {
      const item = boardMap.get(t.table_number);
      const cls = ['tbl'];
      const attrs = {};
      if (t.is_game) cls.push('game');
      if (!item) cls.push('free');
      else if (!item.has_mix) cls.push('waiting');
      else {
        cls.push('active');
        attrs['data-served'] = item.served_at;
        attrs['data-last'] = item.last_served_at || item.served_at;
      }

      const el = HL.h('div', Object.assign({
        class: cls.join(' '),
        style: { left: t.pos_x + '%', top: t.pos_y + '%' },
      }, attrs), [
        HL.h('div', { class: 'tbl-num' }, String(t.table_number)),
        item ? HL.h('div', { class: 'tbl-name' }, item.guest.nickname)
             : HL.h('div', { class: 'tbl-name dim' }, t.label || 'свободен'),
        item && item.has_mix
          ? HL.h('div', { class: 'tbl-timer' }, fmtElapsed(item.served_at))
          : (item ? HL.h('div', { class: 'tbl-timer wait' }, 'ждёт') : null),
        t.is_game ? HL.h('div', { class: 'tbl-badge' }, '🎮') : null,
        // Счётчик кальянов, если их больше одного
        (item && item.hookah_count > 1)
          ? HL.h('div', { class: 'tbl-count' }, '×' + item.hookah_count) : null,
      ]);
      el.onclick = () => {
        if (!item) return HL.toast('Стол свободен');
        if (!item.has_mix) openMixModal(item, false);
        else openTableDetails(item, t);
      };
      floor.appendChild(el);
    }
  }

  /** Барная стойка — прямоугольник вдоль выбранной стороны зала. */
  function makeBarEl(bar) {
    const len = Math.max(10, Math.min(100, Number(bar.length) || 80));
    const th = Math.max(4, Math.min(25, Number(bar.thickness) || 9));
    const st = { position: 'absolute' };
    if (bar.side === 'top' || bar.side === 'bottom') {
      st.left = ((100 - len) / 2) + '%';
      st.width = len + '%';
      st.height = th + '%';
      st[bar.side] = '0';
    } else {
      st.top = ((100 - len) / 2) + '%';
      st.height = len + '%';
      st.width = th + '%';
      st[bar.side] = '0';
    }
    const vertical = bar.side === 'left' || bar.side === 'right';
    return HL.h('div', { class: 'floor-bar' + (vertical ? ' vertical' : ''), style: st }, [
      HL.h('span', {}, bar.label || 'БАР'),
    ]);
  }

  // ---------- Модалка микса ----------
  /**
   * Модалка микса. mode:
   *   {}                 — первый кальян за столом
   *   { addHookah:true } — добавить ЕЩЁ один кальян (своё время в истории)
   *   { replace:true }   — замена на игровом столе (сброс лимита)
   *   isEdit=true        — правка состава первого кальяна (время не меняется)
   */
  function openMixModal(item, isEdit, mode) {
    mode = mode || {};
    const back = HL.h('div', { class: 'modal-back show' });
    const state = {
      items: (isEdit && item.mix.length)
        ? item.mix.map(p => ({ ...p }))
        : [{ brand: brands[0] || '', name: '', percent: 100 }],
    };
    const rowsBox = HL.h('div');
    const totalEl = HL.h('span', { class: 'badge warn' }, '0%');

    function updTotal() {
      const sum = state.items.reduce((a, b) => a + (Number(b.percent) || 0), 0);
      totalEl.textContent = sum + '%';
      totalEl.className = 'badge ' + (sum === 100 ? 'success' : 'warn');
    }

    function renderRows() {
      rowsBox.innerHTML = '';
      state.items.forEach((it, idx) => {
        const brandSel = HL.h('select', { class: 'input', style: { flex: '0 0 38%' } });
        for (const b of brands) brandSel.appendChild(HL.h('option', { value: b }, b));
        brandSel.value = it.brand || brands[0] || '';
        brandSel.onchange = () => { it.brand = brandSel.value; };

        const nameInp = HL.h('input', { class: 'input', type: 'text', placeholder: 'Вкус', style: { flex: 1 } });
        nameInp.value = it.name;
        nameInp.oninput = () => { it.name = nameInp.value; };

        const pctInp = HL.h('input', {
          class: 'input', type: 'number', min: 1, max: 100, inputmode: 'numeric',
          style: { width: '66px', textAlign: 'center' },
        });
        pctInp.value = it.percent;
        pctInp.oninput = () => {
          it.percent = Math.max(0, Math.min(100, parseInt(pctInp.value || '0', 10)));
          updTotal();
        };

        const presets = HL.h('div', { class: 'pct-presets' });
        for (const p of PCT) {
          const b = HL.h('button', { class: 'pct-btn', type: 'button' }, p + '%');
          b.onclick = () => { it.percent = p; pctInp.value = p; updTotal(); };
          presets.appendChild(b);
        }

        rowsBox.appendChild(HL.h('div', { class: 'mix-edit-row' }, [
          HL.h('div', { class: 'row', style: { gap: '6px' } }, [
            brandSel, nameInp, pctInp,
            HL.h('button', {
              class: 'btn ghost small', type: 'button',
              onClick: () => { state.items.splice(idx, 1); renderRows(); updTotal(); },
            }, '×'),
          ]),
          presets,
        ]));
      });
      updTotal();
    }

    const histBox = HL.h('div', { class: 'hidden', style: { marginTop: '10px' } });
    let histLoaded = false;
    const histBtn = HL.h('button', { class: 'btn ghost small', type: 'button' }, '📖 История гостя');
    histBtn.onclick = async () => {
      histBox.classList.toggle('hidden');
      if (histLoaded) return;
      histLoaded = true;
      histBox.innerHTML = '<div class="muted">Загрузка…</div>';
      try {
        const mixes = await HL.api(`/api/staff/guests/${item.guest.id}/recent-mixes`);
        histBox.innerHTML = '';
        if (!mixes.length) {
          histBox.appendChild(HL.h('div', { class: 'muted' }, 'Прошлых миксов нет.'));
          return;
        }
        for (const m of mixes) {
          const summary = m.mix.map(p => `${p.percent}% ${p.name}`).join(' + ');
          const row = HL.h('div', { class: 'hist-mix' }, [
            HL.h('div', { style: { flex: 1, minWidth: 0 } }, [
              HL.h('div', { style: { fontSize: '11px', color: 'var(--text-muted)' } },
                HL.fmtDateTimeInTz(m.visit_date) + (m.rating ? ' · ★' + m.rating : '') + (m.is_favorite ? ' ♥' : '')),
              HL.h('div', { style: { fontSize: '13px' } }, summary),
            ]),
            HL.h('button', { class: 'btn small', type: 'button' }, '↻'),
          ]);
          row.querySelector('button').onclick = () => {
            state.items = m.mix.map(p => ({ brand: p.brand, name: p.name, percent: p.percent }));
            renderRows();
            histBox.classList.add('hidden');
            HL.toast('Микс подставлен');
          };
          histBox.appendChild(row);
        }
      } catch (e) { histBox.innerHTML = '<div class="muted">' + e.message + '</div>'; }
    };

    const modal = HL.h('div', { class: 'modal', style: { maxWidth: '560px' } }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { style: { margin: 0, fontSize: '18px' } },
          (mode.addHookah ? `+ Кальян №${(item.hookah_count || 0) + 1} · ` :
           mode.replace ? '🔄 Замена · ' : '') +
          `Стол №${item.table_number} · ${item.guest.nickname}`),
        HL.h('button', { class: 'btn ghost small', type: 'button', onClick: () => back.remove() }, '×'),
      ]),
      mode.addHookah ? HL.h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '-4px' } },
        'Время подачи запишется отдельно в историю стола.') : null,
      HL.h('div', { class: 'row', style: { margin: '8px 0' } }, [histBtn]),
      histBox,
      rowsBox,
      HL.h('div', { class: 'row between', style: { marginTop: '10px' } }, [
        totalEl,
        HL.h('div', { class: 'row', style: { gap: '6px' } }, [
          HL.h('button', {
            class: 'btn ghost small', type: 'button',
            onClick: () => { state.items.push({ brand: brands[0] || '', name: '', percent: 0 }); renderRows(); },
          }, '+ вкус'),
          HL.h('button', {
            class: 'btn ghost small', type: 'button',
            onClick: () => {
              const n = state.items.length; if (!n) return;
              const eq = Math.floor(100 / n);
              state.items.forEach((it, i) => it.percent = i === n - 1 ? 100 - eq * (n - 1) : eq);
              renderRows();
            },
          }, 'Поровну'),
        ]),
      ]),
      HL.h('button', {
        class: 'btn full big', type: 'button', style: { marginTop: '12px' },
        onClick: async () => {
          const items = state.items.filter(i => i.brand && i.name && i.percent > 0);
          if (!items.length) return HL.err('Добавьте вкус');
          const sum = items.reduce((a, b) => a + Number(b.percent), 0);
          if (sum !== 100) return HL.err('Сумма должна быть 100%, сейчас ' + sum);
          try {
            if (mode.addHookah) {
              const r = await HL.api(`/api/staff/visits/${item.visit_id}/add-hookah`, {
                method: 'POST', body: { mix: items },
              });
              HL.ok(`Кальян №${r.hookah_number} добавлен`);
            } else if (mode.replace) {
              await HL.api(`/api/staff/visits/${item.visit_id}/replace-hookah`, {
                method: 'POST', body: { mix: items },
              });
              HL.ok('Кальян заменён, отсчёт лимита сброшен');
            } else {
              await HL.api(`/api/staff/visits/${item.visit_id}/mix`, {
                method: 'PATCH', body: { mix: items },
              });
              HL.ok(isEdit ? 'Микс обновлён' : 'Микс записан');
            }
            back.remove(); loadBoard();
          } catch (e) { HL.err(e.message); }
        },
      }, mode.addHookah ? '+ Добавить кальян'
         : mode.replace ? '🔄 Заменить'
         : isEdit ? 'Обновить' : '✓ Записать микс'),

      // «Ошибка»: гость числится за столом, но его нет в зале (балуется удалённо).
      // Показываем только при первичной записи (не при добавлении/замене кальяна).
      (!mode.addHookah && !mode.replace && !isEdit)
        ? HL.h('button', {
            class: 'btn ghost full', type: 'button', style: { marginTop: '8px', color: '#f87171' },
            onClick: () => { back.remove(); flagFraud(item); },
          }, '⚠️ Ошибка — гостя нет в зале')
        : null,
    ]);
    back.appendChild(modal);
    document.body.appendChild(back);
    renderRows();
  }

  /**
   * Мастер отмечает посещение как ошибочное: гость «зашёл» со своего профиля,
   * не находясь в заведении. Пишем в журнал с данными гостя (для админа).
   */
  function flagFraud(item) {
    const back = HL.h('div', { class: 'modal-back show' });
    const noteInp = HL.h('textarea', {
      class: 'input', placeholder: 'Комментарий (необязательно): например, «сидит дома, обновляет профиль»',
      style: { minHeight: '60px', marginTop: '10px' }, maxlength: 300,
    });
    back.appendChild(HL.h('div', { class: 'modal', style: { maxWidth: '440px' } }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { style: { margin: 0, color: '#f87171' } }, '⚠️ Отметить ошибку'),
        HL.h('button', { class: 'btn ghost small', type: 'button', onClick: () => back.remove() }, '×'),
      ]),
      HL.h('p', { class: 'muted', style: { fontSize: '13px' } },
        `Стол №${item.table_number}, гость ${item.guest.nickname}. `
        + 'Используйте, если гость числится за столом, но его нет в заведении '
        + '(зашёл в профиль удалённо). Посещение закроется, а запись с данными '
        + 'гостя попадёт в журнал администратора.'),
      noteInp,
      HL.h('button', {
        class: 'btn full big', type: 'button', style: { marginTop: '12px', background: '#dc2626' },
        onClick: async () => {
          try {
            await HL.api(`/api/staff/visits/${item.visit_id}/flag-fraud`, {
              method: 'POST', body: { note: noteInp.value.trim() },
            });
            HL.ok('Отмечено как ошибка и записано в журнал');
            back.remove(); loadBoard();
          } catch (e) { HL.err(e.message); }
        },
      }, 'Подтвердить'),
      HL.h('button', {
        class: 'btn ghost full', type: 'button', style: { marginTop: '8px' },
        onClick: () => back.remove(),
      }, 'Отмена'),
    ]));
    document.body.appendChild(back);
  }

  // ---------- Детали активного стола ----------
  async function openTableDetails(item, table) {
    const back = HL.h('div', { class: 'modal-back show' });
    const isGame = table.is_game;
    const lastIso = item.last_served_at || item.served_at;
    const minsSinceLast = elapsedMin(lastIso);
    const over = isGame && minsSinceLast >= gameLimitMin;

    const hookahBox = HL.h('div', { class: 'hookah-list' }, [
      HL.h('div', { class: 'muted' }, 'Загрузка…'),
    ]);

    const modal = HL.h('div', { class: 'modal', style: { maxWidth: '480px' } }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { style: { margin: 0 } }, `Стол №${item.table_number}` + (isGame ? ' 🎮' : '')),
        HL.h('button', { class: 'btn ghost small', type: 'button', onClick: () => back.remove() }, '×'),
      ]),
      HL.h('div', { class: 'muted' },
        item.guest.nickname + (item.guest.internal_name ? ' · ' + item.guest.internal_name : '')),
      HL.h('div', { class: 'dim', style: { fontSize: '12px' } },
        item.guest.phone + ' · ' + item.guest.visits_count + ' визитов'),

      // Время сессии (от первого кальяна)
      HL.h('div', { class: 'timer-big center', style: { margin: '12px 0 4px', fontSize: '32px' } },
        '⏱ ' + fmtElapsed(item.served_at)),
      HL.h('div', { class: 'dim center', style: { fontSize: '11px' } }, 'общее время за столом'),

      // Лимит игрового стола — от ПОСЛЕДНЕГО кальяна
      isGame ? HL.h('div', {
        class: 'badge',
        style: Object.assign(
          { display: 'block', textAlign: 'center', padding: '10px', marginTop: '10px' },
          over ? { color: '#f87171', borderColor: '#f87171' } : {}),
      }, over
        ? `⚠️ Прошло ${minsSinceLast} мин с последнего кальяна (лимит ${gameLimitMin}) — нужна замена или гость уходит`
        : `Игровой стол · до замены осталось ${Math.max(0, gameLimitMin - minsSinceLast)} мин`) : null,

      HL.h('div', { style: { marginTop: '14px' } }, [
        HL.h('div', { class: 'row between', style: { marginBottom: '6px' } }, [
          HL.h('b', { style: { fontSize: '14px' } }, 'Кальяны за столом'),
          HL.h('span', { class: 'badge accent small' }, String(item.hookah_count || 1)),
        ]),
        hookahBox,
      ]),

      item.comment ? HL.h('div', {
        class: 'badge',
        style: { display: 'block', padding: '10px', whiteSpace: 'pre-wrap', marginTop: '8px' },
      }, '«' + item.comment + '»') : null,

      // + Кальян — добавляет ещё один со своим временем
      HL.h('button', {
        class: 'btn full big', type: 'button', style: { marginTop: '12px' },
        onClick: () => { back.remove(); openMixModal(item, false, { addHookah: true }); },
      }, '+ Добавить кальян'),

      // Замена на игровом столе — сбрасывает отсчёт лимита
      isGame ? HL.h('button', {
        class: 'btn alt full', type: 'button', style: { marginTop: '8px' },
        onClick: () => { back.remove(); openMixModal(item, false, { replace: true }); },
      }, '🔄 Заменить кальян (сброс лимита)') : null,

      HL.h('button', {
        class: 'btn ghost full', type: 'button', style: { marginTop: '8px' },
        onClick: () => { back.remove(); openMixModal(item, true); },
      }, '✎ Изменить первый микс'),

      HL.h('button', {
        class: 'btn success full big', type: 'button', style: { marginTop: '8px' },
        onClick: async () => {
          if (!confirm(`Закрыть стол №${item.table_number}?`)) return;
          try {
            const r = await HL.api(`/api/staff/visits/${item.visit_id}/close`, { method: 'POST' });
            HL.ok('Стол закрыт' + (r.duration_minutes != null ? ` · ${r.duration_minutes} мин` : ''));
            back.remove(); loadBoard();
          } catch (e) { HL.err(e.message); }
        },
      }, '✓ Столик ушёл'),

      HL.h('button', {
        class: 'btn ghost full', type: 'button', style: { marginTop: '8px', color: '#f87171' },
        onClick: () => { back.remove(); flagFraud(item); },
      }, '⚠️ Ошибка — гостя нет в зале'),
    ]);
    back.appendChild(modal);
    document.body.appendChild(back);

    // Подгружаем список кальянов с их временами
    try {
      const hookahs = await HL.api(`/api/staff/visits/${item.visit_id}/hookahs`);
      hookahBox.innerHTML = '';
      if (!hookahs.length) {
        hookahBox.appendChild(HL.h('div', { class: 'muted' }, 'Пока ни одного.'));
        return;
      }
      for (const h of hookahs) {
        const mixTxt = h.mix.map(p => `${p.percent}% ${p.brand} ${p.name}`).join(' + ');
        hookahBox.appendChild(HL.h('div', { class: 'hookah-row' }, [
          HL.h('div', { class: 'hookah-seq' }, '#' + h.number),
          HL.h('div', { style: { flex: 1, minWidth: 0 } }, [
            HL.h('div', { style: { fontSize: '13px' } }, mixTxt),
            HL.h('div', { class: 'dim', style: { fontSize: '11px', marginTop: '2px' } },
              '🕐 ' + HL.fmtTimeOnlyInTz(h.served_at)
              + ' · ' + fmtElapsed(h.served_at) + ' назад'
              + (h.staff_name ? ' · ' + h.staff_name : '')),
          ]),
        ]));
      }
    } catch (e) {
      hookahBox.innerHTML = '';
      hookahBox.appendChild(HL.h('div', { class: 'muted' }, e.message));
    }
  }

  // ---------- История ----------
  function setupHistory() {
    const d = HL.el('#hist-date');
    const tz = HL.settings.timezone || 'Asia/Vladivostok';
    d.value = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    d.onchange = loadHistory;
  }

  async function loadHistory() {
    const box = HL.el('#hist-list');
    box.innerHTML = '<div class="muted center" style="padding:20px">Загрузка…</div>';
    let data;
    try { data = await HL.api('/api/staff/history?date=' + encodeURIComponent(HL.el('#hist-date').value)); }
    catch (e) { box.innerHTML = '<div class="muted">' + e.message + '</div>'; return; }

    const served = data.items.filter(i => i.mix.length);
    HL.el('#hist-summary').textContent = `${data.items.length} гостей · ${served.length} кальянов`;

    box.innerHTML = '';
    if (!data.items.length) {
      box.appendChild(HL.h('div', { class: 'muted center', style: { padding: '30px' } },
        'В этот день посещений не было.'));
      return;
    }
    for (const it of data.items) {
      const mixTxt = it.mix.length
        ? it.mix.map(p => `${p.percent}% ${p.name}`).join(' + ')
        : '— микс не записан —';
      box.appendChild(HL.h('div', { class: 'card compact' }, [
        HL.h('div', { class: 'row', style: { gap: '6px', alignItems: 'baseline', flexWrap: 'wrap' } }, [
          HL.h('b', { class: 'gradient-text' }, '№' + (it.table_number ?? '—')),
          HL.h('span', { style: { fontWeight: 600 } }, it.guest.nickname),
          it.hookah_count > 1
            ? HL.h('span', { class: 'badge accent small' }, '×' + it.hookah_count + ' кальяна') : null,
          it.rating ? HL.h('span', { class: 'badge warn small' }, '★' + it.rating) : null,
        ]),
        HL.h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '2px' } },
          HL.fmtTimeOnlyInTz(it.served_at || it.scanned_at)
          + (it.closed_at ? ' – ' + HL.fmtTimeOnlyInTz(it.closed_at) : ' · сейчас')
          + (it.duration_min != null ? ` (${it.duration_min} мин)` : '')),
        HL.h('div', { style: { fontSize: '13px', marginTop: '4px' } }, mixTxt),
        it.staff_name ? HL.h('div', { class: 'dim', style: { fontSize: '11px', marginTop: '2px' } },
          'мастер: ' + it.staff_name) : null,
      ]));
    }
  }

  // ---------- Гости ----------
  function setupSearch() {
    let t;
    HL.el('#guest-search').oninput = (e) => {
      clearTimeout(t);
      t = setTimeout(() => loadGuests(e.target.value.trim()), 250);
    };
  }

  async function loadGuests(q) {
    const list = HL.el('#guests-list');
    list.innerHTML = '';
    let guests;
    try { guests = await HL.api('/api/staff/guests?q=' + encodeURIComponent(q)); }
    catch (e) { HL.err(e.message); return; }
    if (!guests.length) {
      list.appendChild(HL.h('div', { class: 'muted center', style: { gridColumn: '1/-1' } }, 'Не найдено.'));
      return;
    }
    for (const g of guests) {
      const c = HL.h('div', { class: 'card compact', style: { cursor: 'pointer' } }, [
        HL.h('div', { class: 'row between' }, [
          HL.h('div', { style: { minWidth: 0 } }, [
            HL.h('div', { style: { fontWeight: 700 } }, g.nickname),
            HL.h('div', { class: 'dim', style: { fontSize: '12px' } }, g.phone),
          ]),
          HL.h('span', { class: 'badge accent small' }, String(g.visits_count)),
        ]),
      ]);
      c.onclick = () => openGuestCard(g.id);
      list.appendChild(c);
    }
  }

  async function openGuestCard(id) {
    let data;
    try { data = await HL.api('/api/staff/guests/' + id); }
    catch (e) { return HL.err(e.message); }
    HL.el('#work-view').classList.add('hidden');
    const v = HL.el('#guest-view');
    v.classList.remove('hidden');
    v.innerHTML = '';
    const g = data.guest;

    v.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('div', {}, [
          HL.h('h1', { class: 'gradient-text', style: { margin: 0, fontSize: '22px' } }, g.nickname),
          HL.h('div', { class: 'dim', style: { fontSize: '13px' } }, g.phone),
        ]),
        HL.h('button', {
          class: 'btn ghost small',
          onClick: () => {
            v.classList.add('hidden');
            HL.el('#work-view').classList.remove('hidden');
          },
        }, '← Назад'),
      ]),
      HL.h('div', { class: 'field', style: { marginTop: '12px', marginBottom: 0 } }, [
        HL.h('label', {}, 'Внутреннее имя (только для персонала)'),
        (() => {
          const i = HL.h('input', { class: 'input', type: 'text' });
          i.value = g.internal_name || '';
          let t;
          i.oninput = () => {
            clearTimeout(t);
            t = setTimeout(() => HL.api(`/api/staff/guests/${id}/internal-name`, {
              method: 'PATCH', body: { internal_name: i.value },
            }).catch(e => HL.err(e.message)), 600);
          };
          return i;
        })(),
      ]),
    ]));

    for (const visit of data.visits) {
      const mixTxt = visit.mix.length
        ? visit.mix.map(p => `${p.percent}% ${p.brand} ${p.name}`).join(' + ')
        : '—';
      v.appendChild(HL.h('div', { class: 'card compact' }, [
        HL.h('div', { class: 'row between' }, [
          HL.h('div', { class: 'dim', style: { fontSize: '12px' } },
            HL.fmtDateTimeInTz(visit.visit_date)
            + (visit.table_number ? ' · Стол №' + visit.table_number : '')),
          visit.rating ? HL.h('span', { class: 'badge warn small' }, '★' + visit.rating) : null,
        ]),
        HL.h('div', { style: { fontSize: '13px', marginTop: '4px' } }, mixTxt),
        visit.staff_name ? HL.h('div', { class: 'dim', style: { fontSize: '11px' } },
          'мастер: ' + visit.staff_name) : null,
        visit.comment ? HL.h('div', {
          class: 'dim', style: { fontSize: '12px', marginTop: '4px', fontStyle: 'italic' },
        }, '«' + visit.comment + '»') : null,
      ]));
    }
  }

  // ---------- Помощь ----------
  function showHelp() {
    const back = HL.h('div', { class: 'modal-back show' });
    back.appendChild(HL.h('div', { class: 'modal', style: { maxWidth: '540px' } }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { class: 'gradient-text', style: { margin: 0 } }, 'Как работать с панелью'),
        HL.h('button', { class: 'btn ghost small', type: 'button', onClick: () => back.remove() }, '×'),
      ]),
      HL.h('div', { class: 'help-body' }, [
        HL.h('h3', {}, '🗺 Вкладка «Зал»'),
        HL.h('p', {}, 'Схема столов вашего зала. Цвет показывает состояние:'),
        HL.h('ul', {}, [
          HL.h('li', {}, [HL.h('b', { style: { color: '#f87171' } }, 'Красный мигает'), ' — гость сел и отсканировал QR. Он ждёт вас. Нажмите на стол, чтобы записать микс.']),
          HL.h('li', {}, [HL.h('b', { style: { color: '#34d399' } }, 'Зелёный'), ' — микс записан, идёт таймер. Видно, сколько времени гость курит.']),
          HL.h('li', {}, [HL.h('b', { class: 'dim' }, 'Серый'), ' — стол свободен.']),
          HL.h('li', {}, [HL.h('b', {}, '🎮 Игровой стол'), ' — лимит ' + gameLimitMin + ' минут. Когда время выходит, стол загорается оранжевым: нужно либо заменить кальян, либо гость уходит.']),
        ]),
        HL.h('h3', {}, '💨 Как записать микс'),
        HL.h('ol', {}, [
          HL.h('li', {}, 'Нажмите на красный (мигающий) стол.'),
          HL.h('li', {}, 'Выберите бренд из списка, впишите вкус, укажите процент. Кнопки 5% / 10% / 25% / 50% / 70% — быстрая подстановка.'),
          HL.h('li', {}, '«+ вкус» добавит ещё позицию. «Поровну» разделит проценты автоматически.'),
          HL.h('li', {}, 'Сумма процентов должна быть ровно 100%.'),
          HL.h('li', {}, 'Нажмите «✓ Записать микс». Стол станет зелёным, таймер пойдёт.'),
        ]),
        HL.h('h3', {}, '↻ Гость хочет «как в прошлый раз»'),
        HL.h('p', {}, 'В окне ввода нажмите «📖 История гостя» — увидите его прошлые миксы с датами и оценками. Кнопка ↻ рядом с любым миксом подставит его состав в форму. Останется нажать «Записать».'),
        HL.h('h3', {}, '➕ Гость просит ещё один кальян'),
        HL.h('p', {}, 'Нажмите на зелёный стол → «+ Добавить кальян». Запишется отдельно, со своим временем подачи. На столе появится ×2. В истории будут видны оба кальяна и время каждого.'),

        HL.h('h3', {}, '🚫 Один гость — один стол'),
        HL.h('p', {}, 'Если гость пересел и отсканировал другой QR, прошлый стол закроется автоматически. Один и тот же гость не может числиться за двумя столами.'),

        HL.h('h3', {}, '✓ Гость уходит'),
        HL.h('p', {}, 'Нажмите на зелёный стол → «✓ Столик ушёл». Стол освободится, длительность сессии сохранится.'),
        HL.h('h3', {}, '📖 Вкладка «История»'),
        HL.h('p', {}, 'Все гости за выбранный день: когда сидели, какой был микс, сколько времени, кто обслуживал, какая оценка. Можно листать по датам.'),
        HL.h('h3', {}, '👥 Вкладка «Гости»'),
        HL.h('p', {}, 'Поиск по всей базе. Открыв гостя, увидите его полную историю и сможете задать «внутреннее имя» — заметку, которую видит только персонал.'),
        HL.h('h3', {}, '❗ Важно'),
        HL.h('ul', {}, [
          HL.h('li', {}, 'База гостей общая у всех мастеров — историю видят все.'),
          HL.h('li', {}, 'Все ваши действия записываются на ваше имя.'),
          HL.h('li', {}, 'Гость НЕ видит, кто делал ему кальян. Это видно только персоналу и админу.'),
        ]),
      ]),
      HL.h('button', {
        class: 'btn full', type: 'button', style: { marginTop: '12px' },
        onClick: () => back.remove(),
      }, 'Понятно'),
    ]));
    document.body.appendChild(back);
  }
})();
