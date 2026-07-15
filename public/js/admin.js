// Админ-панель.

(async function () {
  await HL.loadPublicSettings();
  HL.el('#lounge-name').textContent = HL.settings.lounge_name || 'Кальянная';

  // Уже залогинены?
  try {
    const me = await HL.api('/api/staff/me');
    if (me.staff && me.staff.role === 'admin') { enterAdmin(me.staff); }
    else { showLogin(); }
  } catch { showLogin(); }

  HL.el('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = HL.el('#admin-name').value.trim();
    const password = HL.el('#admin-pwd').value;
    try {
      const r = await HL.api('/api/staff/login-admin', { method: 'POST', body: { name, password } });
      enterAdmin(r.staff);
    } catch (err) { HL.err(err.message); }
  });

  HL.el('#logout-btn').addEventListener('click', async () => {
    await HL.api('/api/staff/logout', { method: 'POST' });
    location.reload();
  });

  function showLogin() {
    HL.el('#login-view').classList.remove('hidden');
    HL.el('#app-view').classList.add('hidden');
  }

  function enterAdmin(staff) {
    HL.el('#login-view').classList.add('hidden');
    HL.el('#app-view').classList.remove('hidden');
    HL.el('#logout-btn').classList.remove('hidden');
    const chip = HL.el('#user-chip');
    chip.classList.remove('hidden');
    chip.textContent = 'Админ: ' + staff.name;

    HL.els('.tab').forEach(t => {
      t.addEventListener('click', () => switchTab(t.dataset.tab));
    });
    switchTab('dash');
  }

  function switchTab(name) {
    HL.els('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    HL.els('.tab-content').forEach(c => c.classList.add('hidden'));
    const el = HL.el('#tab-' + name);
    el.classList.remove('hidden');
    if (name === 'dash') renderDash(el);
    else if (name === 'floor') renderFloorEditor(el);
    else if (name === 'guests') renderGuests(el);
    else if (name === 'staff') renderStaff(el);
    else if (name === 'qr') renderQr(el);
    else if (name === 'data') renderData(el);
    else if (name === 'security') renderSecurity(el);
    else if (name === 'settings') renderSettings(el);
  }

  // ==========================================================================
  // СВОДКА
  // ==========================================================================
  let dashDate = null;

  async function renderDash(root) {
    root.innerHTML = '<div class="card"><p class="muted">Загрузка…</p></div>';
    let a;
    try { a = await HL.api('/api/admin/analytics' + (dashDate ? '?date=' + encodeURIComponent(dashDate) : '')); }
    catch (e) {
      root.innerHTML = '';
      root.appendChild(HL.h('div', { class: 'card' }, 'Ошибка: ' + e.message));
      return;
    }
    root.innerHTML = '';

    // Селектор дня (последние 7 дней)
    const strip = HL.h('div', { class: 'day-strip' });
    for (const d of a.week) {
      const dt = new Date(d.date + 'T12:00:00Z');
      const dow = ['вс','пн','вт','ср','чт','пт','сб'][dt.getUTCDay()];
      const chip = HL.h('button', {
        class: 'day-chip' + ((dashDate || a.day.date) === d.date ? ' active' : ''), type: 'button',
      }, [
        HL.h('div', { class: 'dc-dow' }, dow),
        HL.h('div', { class: 'dc-day' }, String(dt.getUTCDate())),
        HL.h('div', { class: 'dc-count' }, String(d.count)),
      ]);
      chip.onclick = () => { dashDate = d.date; renderDash(root); };
      strip.appendChild(chip);
    }
    root.appendChild(HL.h('div', { class: 'card', style: { padding: '12px' } }, [
      HL.h('div', { class: 'row between', style: { marginBottom: '8px' } }, [
        HL.h('h2', { style: { margin: 0, fontSize: '16px' } }, '📅 Выберите день'),
        HL.h('button', {
          class: 'btn ghost small', type: 'button',
          onClick: () => { dashDate = null; renderDash(root); },
        }, 'Сегодня'),
      ]),
      strip,
    ]));

    // Показатели дня
    root.appendChild(HL.h('h2', { style: { margin: '16px 0 10px', fontSize: '17px' } },
      'Показатели за ' + a.day.date));
    root.appendChild(HL.h('div', { class: 'grid cols-3' }, [
      stat(a.day.scans, 'Гостей пришло'),
      stat(a.day.served, 'Кальянов сделано'),
      stat(a.day.closed, 'Столов закрыто'),
      stat(a.day.avg_rating ?? '—', 'Средняя оценка'),
      stat(a.day.avg_session_min ?? '—', 'Ср. сессия, мин'),
      stat(a.day_masters.length, 'Мастеров в смене'),
    ]));

    // Мастера за день
    const mc = HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, '👤 Мастера за этот день'),
    ]);
    if (!a.day_masters.length) {
      mc.appendChild(HL.h('p', { class: 'muted' }, 'В этот день никто не работал.'));
    } else {
      const t = HL.h('table', { class: 't' });
      t.innerHTML = '<thead><tr><th>Имя</th><th>Кальянов</th><th>Оценка</th><th>Ср. мин</th><th></th></tr></thead>';
      const tb = HL.h('tbody');
      for (const m of a.day_masters) {
        tb.appendChild(HL.h('tr', {}, [
          HL.h('td', {}, m.name),
          HL.h('td', {}, String(m.visits)),
          HL.h('td', {}, m.avg_rating != null ? String(m.avg_rating) : '—'),
          HL.h('td', {}, m.avg_session_min != null ? String(m.avg_session_min) : '—'),
          HL.h('td', {}, HL.h('button', {
            class: 'btn small ghost', onClick: () => openMasterStats(m.id, m.name),
          }, 'Детали')),
        ]));
      }
      t.appendChild(tb);
      mc.appendChild(t);
    }
    root.appendChild(mc);

    // Вкусы за день
    if (a.day_flavors.length) {
      const fc = HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
        HL.h('h2', {}, '🌿 Вкусы за этот день'),
      ]);
      const max = a.day_flavors[0].count;
      for (const f of a.day_flavors) fc.appendChild(bar(f.name, f.count, max));
      root.appendChild(fc);
    }

    // Общая статистика
    root.appendChild(HL.h('h2', { style: { margin: '20px 0 10px', fontSize: '17px' } }, 'Общая статистика'));
    root.appendChild(HL.h('div', { class: 'grid cols-4' }, [
      stat(a.totals.guests, 'Всего гостей'),
      stat(a.totals.visits, 'Всего посещений'),
      stat(a.totals.avg_rating ?? '—', 'Средняя оценка'),
      stat(a.totals.staff, 'Сотрудников'),
    ]));

    root.appendChild(HL.h('div', { class: 'grid cols-2', style: { marginTop: '14px' } }, [
      (() => {
        const c = HL.h('div', { class: 'card' }, [HL.h('h2', {}, '🌿 Топ вкусов (30 дней)')]);
        if (!a.top_flavors.length) { c.appendChild(HL.h('p', { class: 'muted' }, 'Нет данных.')); return c; }
        const max = a.top_flavors[0].count;
        for (const f of a.top_flavors) c.appendChild(bar(f.name, f.count, max));
        return c;
      })(),
      (() => {
        const c = HL.h('div', { class: 'card' }, [HL.h('h2', {}, '🏷 Бренды (30 дней)')]);
        if (!a.top_brands.length) { c.appendChild(HL.h('p', { class: 'muted' }, 'Нет данных.')); return c; }
        const max = a.top_brands[0].count;
        for (const b of a.top_brands) c.appendChild(bar(b.name, b.count, max));
        return c;
      })(),
    ]));

    if (a.rating_distribution.length) {
      const rc = HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
        HL.h('h2', {}, '⭐ Распределение оценок'),
      ]);
      const total = a.rating_distribution.reduce((s2, r) => s2 + r.c, 0);
      for (const r of a.rating_distribution) rc.appendChild(bar('★'.repeat(r.rating), r.c, total));
      root.appendChild(rc);
    }
  }

  function bar(label, count, max) {
    return HL.h('div', { class: 'bar-row' }, [
      HL.h('div', { class: 'bar-label', title: label }, label),
      HL.h('div', { class: 'bar-track' }, [
        HL.h('div', { class: 'bar-fill', style: { width: (count / max * 100) + '%' } }),
      ]),
      HL.h('div', { class: 'bar-value' }, String(count)),
    ]);
  }

  function stat(value, label) {
    return HL.h('div', { class: 'stat' }, [
      HL.h('div', { class: 'v' }, String(value)),
      HL.h('div', { class: 'l' }, label),
    ]);
  }

  async function openMasterStats(id, name) {
    let data;
    try { data = await HL.api('/api/admin/staff/' + id + '/stats'); }
    catch (e) { HL.err(e.message); return; }
    const root = HL.el('#tab-dash');
    root.innerHTML = '';

    root.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('div', { class: 'row between' }, [
        HL.h('h2', { style: { margin: 0 } }, 'Статистика: ' + name),
        HL.h('button', { class: 'btn ghost small', onClick: () => renderDash(root) }, '← Назад'),
      ]),
      HL.h('p', { class: 'muted' }, 'Всего посещений в смену этого мастера: ' + data.visits.length),
    ]));

    if (!data.visits.length) return;

    for (const v of data.visits) {
      const card = HL.h('div', { class: 'card visit' }, [
        HL.h('div', { class: 'visit-head' }, [
          HL.h('div', {}, [
            HL.h('div', { class: 'visit-date' }, HL.fmtDate(v.visit_date)),
            HL.h('div', { class: 'visit-master' }, 'Гость: ' + v.nickname + ' · ' + v.phone),
          ]),
          v.rating ? HL.h('span', { class: 'badge warn' }, '★ ' + v.rating) : null,
        ]),
        v.mix.length ? mixList(v.mix) : null,
        v.comment ? HL.h('div', { class: 'badge', style: { display: 'block', padding: '10px' } }, '«' + v.comment + '»') : null,
      ]);
      root.appendChild(card);
    }
  }

  function mixList(mix) {
    return HL.h('div', { class: 'mix-list' },
      mix.map(p => HL.h('div', { class: 'mix-row' }, [
        HL.h('span', { class: 'mix-percent' }, p.percent + '%'),
        HL.h('div', {}, [
          HL.h('div', {}, p.name),
          HL.h('div', { class: 'mix-brand' }, p.brand),
        ]),
      ]))
    );
  }

  // ==========================================================================
  // ГОСТИ
  // ==========================================================================
  async function renderGuests(root) {
    root.innerHTML = '';
    const head = HL.h('div', { class: 'card' }, [
      HL.h('h2', { style: { margin: 0 } }, 'Гости'),
      HL.h('div', { class: 'field', style: { marginTop: '10px', marginBottom: 0 } }, [
        HL.h('input', { class: 'input', id: 'g-search', type: 'text', placeholder: 'Поиск по нику, телефону, имени…' }),
      ]),
    ]);
    root.appendChild(head);

    const listBox = HL.h('div', { class: 'grid cols-2', style: { marginTop: '14px' } });
    root.appendChild(listBox);

    const detail = HL.h('div', { id: 'g-detail', style: { marginTop: '14px' } });
    root.appendChild(detail);

    async function load(q = '') {
      listBox.innerHTML = '';
      let guests;
      try { guests = await HL.api('/api/staff/guests?q=' + encodeURIComponent(q)); }
      catch (e) { HL.err(e.message); return; }
      if (!guests.length) {
        listBox.appendChild(HL.h('div', { class: 'muted center', style: { gridColumn: '1 / -1' } }, 'Гостей не найдено.'));
        return;
      }
      for (const g of guests) {
        const card = HL.h('div', { class: 'card', style: { cursor: 'pointer' } }, [
          HL.h('div', { class: 'row between' }, [
            HL.h('div', {}, [
              HL.h('div', { class: 'gradient-text', style: { fontWeight: 700 } }, g.nickname),
              HL.h('div', { class: 'muted', style: { fontSize: '12px' } }, g.phone),
              g.internal_name ? HL.h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '2px' } }, '👤 ' + g.internal_name) : null,
            ]),
            HL.h('div', { class: 'center' }, [
              HL.h('div', { class: 'badge accent' }, g.visits_count + ' визитов'),
              g.last_visit ? HL.h('div', { class: 'muted', style: { fontSize: '11px', marginTop: '4px' } }, HL.fmtDateOnly(g.last_visit)) : null,
            ]),
          ]),
        ]);
        card.addEventListener('click', () => openGuest(g.id));
        listBox.appendChild(card);
      }
    }

    async function openGuest(id) {
      detail.innerHTML = '';
      let data;
      try { data = await HL.api('/api/staff/guests/' + id); }
      catch (e) { HL.err(e.message); return; }
      const g = data.guest;
      const inner = HL.h('div', { class: 'card' }, [
        HL.h('div', { class: 'row between' }, [
          HL.h('h2', { class: 'gradient-text', style: { margin: 0 } }, g.nickname),
          HL.h('button', { class: 'btn ghost small', onClick: () => { detail.innerHTML = ''; } }, '× Закрыть'),
        ]),
        HL.h('div', { class: 'muted', style: { fontSize: '13px' } }, g.phone),
        HL.h('div', { class: 'field', style: { marginTop: '10px' } }, [
          HL.h('label', {}, 'Внутреннее имя'),
          (() => {
            const inp = HL.h('input', { class: 'input', type: 'text' });
            inp.value = g.internal_name || '';
            let t;
            inp.addEventListener('input', () => {
              clearTimeout(t);
              t = setTimeout(async () => {
                try { await HL.api(`/api/staff/guests/${id}/internal-name`, { method: 'PATCH', body: { internal_name: inp.value } }); }
                catch (e) { HL.err(e.message); }
              }, 500);
            });
            return inp;
          })(),
        ]),
        HL.h('div', { class: 'divider' }),
        HL.h('h3', { style: { margin: 0 } }, 'История посещений'),
      ]);
      detail.appendChild(inner);

      if (!data.visits.length) {
        detail.appendChild(HL.h('div', { class: 'muted', style: { padding: '10px' } }, 'Посещений нет.'));
        return;
      }
      for (const v of data.visits) {
        detail.appendChild(HL.h('div', { class: 'card visit' }, [
          HL.h('div', { class: 'visit-head' }, [
            HL.h('div', {}, [
              HL.h('div', { class: 'visit-date' }, HL.fmtDate(v.visit_date)),
              HL.h('div', { class: 'visit-master' }, 'Мастер: ' + (v.staff_name || '—')),
            ]),
            HL.h('div', { class: 'row' }, [
              v.is_favorite ? HL.h('span', { class: 'heart-btn on' }, '♥ Избранное') : null,
              v.rating ? HL.h('span', { class: 'badge warn' }, '★ ' + v.rating) : HL.h('span', { class: 'badge' }, 'Без оценки'),
            ]),
          ]),
          v.mix.length ? mixList(v.mix) : HL.h('div', { class: 'muted', style: { fontSize: '13px' } }, 'Микс не записан'),
          v.comment ? HL.h('div', { class: 'badge', style: { display: 'block', padding: '10px', marginTop: '6px' } }, '«' + v.comment + '»') : null,
        ]));
      }
    }

    let t;
    HL.el('#g-search').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => load(e.target.value.trim()), 250);
    });
    load();
  }

  // ==========================================================================
  // СОТРУДНИКИ
  // ==========================================================================
  async function renderStaff(root) {
    root.innerHTML = '';

    const addCard = HL.h('div', { class: 'card' }, [
      HL.h('h2', {}, 'Добавить сотрудника'),
      HL.h('div', { class: 'grid cols-3' }, [
        HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Имя'), HL.h('input', { class: 'input', id: 'st-name', type: 'text' })]),
        HL.h('div', { class: 'field' }, [
          HL.h('label', {}, 'Роль'),
          (() => {
            const s = HL.h('select', { id: 'st-role' });
            s.appendChild(HL.h('option', { value: 'master' }, 'Кальянный мастер'));
            s.appendChild(HL.h('option', { value: 'admin' }, 'Администратор'));
            return s;
          })(),
        ]),
        HL.h('div', { class: 'field' }, [
          HL.h('label', {}, 'Пароль (обязателен, минимум 4 символа)'),
          HL.h('input', { class: 'input', id: 'st-pwd', type: 'text', placeholder: 'Придумайте пароль', minlength: 4 }),
        ]),
      ]),
      HL.h('button', {
        class: 'btn', type: 'button',
        onClick: async () => {
          const name = HL.el('#st-name').value.trim();
          const role = HL.el('#st-role').value;
          const password = HL.el('#st-pwd').value;
          if (!name) { HL.err('Введите имя'); return; }
          if (!password || password.length < 4) { HL.err('Пароль минимум 4 символа'); return; }
          try {
            await HL.api('/api/admin/staff', { method: 'POST', body: { name, role, password } });
            HL.ok('Сотрудник добавлен');
            renderStaff(root);
          } catch (e) { HL.err(e.message); }
        }
      }, '+ Добавить'),
    ]);
    root.appendChild(addCard);

    const listCard = HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, 'Сотрудники'),
    ]);
    root.appendChild(listCard);

    let staff;
    try { staff = await HL.api('/api/admin/staff'); }
    catch (e) { listCard.appendChild(HL.h('div', { class: 'muted' }, e.message)); return; }

    const table = HL.h('table', { class: 't' }, [
      HL.h('thead', {}, HL.h('tr', {}, [
        HL.h('th', {}, 'Имя'),
        HL.h('th', {}, 'Роль'),
        HL.h('th', {}, 'Активен'),
        HL.h('th', {}, 'Посещ.'),
        HL.h('th', {}, 'Пароль'),
        HL.h('th', {}, 'Действия'),
      ])),
    ]);
    const tbody = HL.h('tbody');
    for (const s of staff) {
      tbody.appendChild(HL.h('tr', {}, [
        HL.h('td', {}, s.name),
        HL.h('td', {}, s.role === 'admin' ? 'Админ' : 'Мастер'),
        HL.h('td', {}, s.active ? '✓' : '—'),
        HL.h('td', {}, String(s.visits_count)),
        HL.h('td', {}, s.has_password ? 'есть' : 'нет'),
        HL.h('td', { class: 'row' }, [
          HL.h('button', {
            class: 'btn ghost small',
            onClick: async () => {
              const newName = prompt('Новое имя:', s.name);
              if (newName == null || newName.trim() === s.name) return;
              try { await HL.api('/api/admin/staff/' + s.id, { method: 'PATCH', body: { name: newName.trim() } }); HL.ok('Сохранено'); renderStaff(root); }
              catch (e) { HL.err(e.message); }
            }
          }, '✎'),
          HL.h('button', {
            class: 'btn ghost small',
            onClick: async () => {
              const pwd = prompt('Новый пароль (пусто = удалить пароль):', '');
              if (pwd == null) return;
              try {
                await HL.api('/api/admin/staff/' + s.id, {
                  method: 'PATCH',
                  body: pwd ? { password: pwd } : { clear_password: true }
                });
                HL.ok('Пароль обновлён'); renderStaff(root);
              } catch (e) { HL.err(e.message); }
            }
          }, '🔑'),
          HL.h('button', {
            class: 'btn ghost small',
            onClick: async () => {
              try { await HL.api('/api/admin/staff/' + s.id, { method: 'PATCH', body: { active: !s.active } }); renderStaff(root); }
              catch (e) { HL.err(e.message); }
            }
          }, s.active ? '⏸' : '▶'),
          HL.h('button', {
            class: 'btn danger small',
            onClick: async () => {
              if (!confirm('Удалить сотрудника «' + s.name + '»?')) return;
              try { await HL.api('/api/admin/staff/' + s.id, { method: 'DELETE' }); renderStaff(root); }
              catch (e) { HL.err(e.message); }
            }
          }, '🗑'),
        ]),
      ]));
    }
    table.appendChild(tbody);
    listCard.appendChild(table);
  }

  // ==========================================================================
  // QR-КОДЫ СТОЛОВ
  // ==========================================================================
  async function renderQr(root) {
    root.innerHTML = '';

    let tables;
    try { tables = await HL.api('/api/admin/tables'); }
    catch (e) { root.appendChild(HL.h('div', { class: 'card' }, 'Ошибка: ' + e.message)); return; }

    const activeCount = tables.filter(t => t.active).length;

    // Панель управления
    const controls = HL.h('div', { class: 'card' }, [
      HL.h('h2', { style: { marginTop: 0 } }, 'Управление столами'),
      HL.h('p', { class: 'muted' }, [
        'Всего активных столов: ',
        HL.h('b', {}, String(activeCount)),
        '. При сканировании QR посетителем система автоматически привяжет его посещение к номеру стола.',
      ]),
      HL.h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '10px' } }, [
        HL.h('div', { class: 'field', style: { marginBottom: 0, flex: '0 0 160px' } }, [
          HL.h('label', {}, 'Количество столов'),
          (() => {
            const inp = HL.h('input', { class: 'input', type: 'number', min: 1, max: 200 });
            inp.value = activeCount;
            inp.id = 'qr-count';
            return inp;
          })(),
        ]),
        HL.h('button', {
          class: 'btn', type: 'button',
          onClick: async () => {
            const count = Number(HL.el('#qr-count').value);
            if (!count || count < 1) { HL.err('Некорректное количество'); return; }
            try {
              await HL.api('/api/admin/tables/set-count', { method: 'POST', body: { count } });
              HL.ok('Обновлено');
              renderQr(root);
            } catch (e) { HL.err(e.message); }
          }
        }, 'Применить'),
        HL.h('button', {
          class: 'btn alt', type: 'button',
          onClick: () => window.print(),
        }, '🖨 Распечатать все QR'),
      ]),
    ]);
    root.appendChild(controls);

    // Плитка QR-кодов
    const grid = HL.h('div', { class: 'qr-grid', style: { marginTop: '14px' } });
    for (const t of tables) {
      if (!t.active) continue;
      const qrUrl = `${location.origin}/t/${t.token}`;
      const tile = HL.h('div', { class: 'qr-tile' }, [
        HL.h('div', { class: 'num' }, '№' + t.table_number),
        HL.h('img', {
          src: `/api/admin/tables/${t.table_number}/qr.svg?v=${encodeURIComponent(t.token)}`,
          alt: 'QR стола ' + t.table_number,
        }),
        HL.h('div', { class: 'link' }, qrUrl),
        HL.h('div', { class: 'row no-print', style: { marginTop: '8px', gap: '6px', justifyContent: 'center' } }, [
          HL.h('a', {
            class: 'btn ghost small', href: `/api/admin/tables/${t.table_number}/qr.png`,
            download: `table-${t.table_number}.png`,
          }, '⬇ PNG'),
          HL.h('button', {
            class: 'btn ghost small', type: 'button',
            onClick: async () => {
              if (!confirm(`Перегенерировать QR стола №${t.table_number}? Старая наклейка перестанет работать.`)) return;
              try {
                await HL.api(`/api/admin/tables/${t.table_number}/regenerate`, { method: 'POST' });
                HL.ok('QR обновлён');
                renderQr(root);
              } catch (e) { HL.err(e.message); }
            }
          }, '↻'),
        ]),
      ]);
      grid.appendChild(tile);
    }
    root.appendChild(grid);
  }

  // ==========================================================================
  // СХЕМА ЗАЛА — редактор: магнитная привязка, бар, количество столов
  // ==========================================================================
  const SNAP = 5;          // шаг магнитной сетки, %
  const ALIGN_TOL = 2.5;   // допуск выравнивания по соседним столам, %

  async function renderFloorEditor(root) {
    root.innerHTML = '<div class="card"><p class="muted">Загрузка…</p></div>';
    let data;
    try { data = await HL.api('/api/admin/tables/layout'); }
    catch (e) {
      root.innerHTML = '';
      root.appendChild(HL.h('div', { class: 'card' }, e.message));
      return;
    }
    root.innerHTML = '';

    const state = data.tables.map(t => ({
      table_number: t.table_number,
      pos_x: t.pos_x ?? 50,
      pos_y: t.pos_y ?? 50,
      is_game: !!t.is_game,
      label: t.label || '',
    }));
    const bar = Object.assign(
      { enabled: false, side: 'top', length: 80, thickness: 9, label: 'БАР' },
      data.bar || {}
    );
    let selected = null;
    let snapEnabled = true;

    // ---- Количество столов ----
    const countInp = HL.h('input', {
      class: 'input', type: 'number', min: 1, max: 200, style: { maxWidth: '110px' },
    });
    countInp.value = state.length || 20;
    root.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('h2', { style: { marginTop: 0 } }, '🪑 Количество столов'),
      HL.h('p', { class: 'muted' },
        'Добавит недостающие столы (с QR-кодами) или скроет лишние. '
        + 'Существующие столы и их история не удаляются.'),
      HL.h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        countInp,
        HL.h('button', {
          class: 'btn', type: 'button',
          onClick: async () => {
            const n = parseInt(countInp.value, 10);
            if (!n || n < 1 || n > 200) return HL.err('Введите число от 1 до 200');
            if (!confirm(`Установить ${n} столов?`)) return;
            try {
              await HL.api('/api/admin/tables/set-count', { method: 'POST', body: { count: n } });
              HL.ok('Готово. Схема перезагружена.');
              renderFloorEditor(root);
            } catch (e) { HL.err(e.message); }
          },
        }, 'Применить'),
      ]),
    ]));

    // ---- Схема ----
    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', { style: { marginTop: 0 } }, '🗺 Схема зала'),
      HL.h('p', { class: 'muted' },
        'Перетаскивайте столы мышью или пальцем. При магнитной привязке они ровняются '
        + 'по сетке и друг по другу — появляются направляющие. Тап по столу — свойства.'),
      (() => {
        const chk = HL.h('input', { type: 'checkbox' });
        chk.checked = snapEnabled;
        chk.onchange = () => { snapEnabled = chk.checked; };
        return HL.h('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' },
        }, [chk, HL.h('span', {}, '🧲 Магнитная привязка (сетка 5% + выравнивание по соседям)')]);
      })(),
    ]));

    const floor = HL.h('div', { class: 'floor editing' });
    const guideV = HL.h('div', { class: 'snap-guide v hidden' });
    const guideH = HL.h('div', { class: 'snap-guide h hidden' });
    root.appendChild(HL.h('div', { class: 'floor-wrap', style: { marginTop: '12px' } }, [floor]));

    // ---- Бар ----
    const barCard = HL.h('div', { class: 'card', style: { marginTop: '12px' } });
    root.appendChild(barCard);

    function renderBarCard() {
      barCard.innerHTML = '';
      const enChk = HL.h('input', { type: 'checkbox' });
      enChk.checked = bar.enabled;
      enChk.onchange = () => { bar.enabled = enChk.checked; drawAll(); renderBarCard(); };

      const kids = [
        HL.h('h2', { style: { marginTop: 0 } }, '🍹 Барная стойка'),
        HL.h('label', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' },
        }, [enChk, HL.h('span', {}, 'Показывать бар на схеме')]),
      ];

      if (bar.enabled) {
        const sideSel = HL.h('select', { class: 'input' });
        for (const opt of [['top', 'Сверху'], ['bottom', 'Снизу'], ['left', 'Слева'], ['right', 'Справа']]) {
          sideSel.appendChild(HL.h('option', { value: opt[0] }, opt[1]));
        }
        sideSel.value = bar.side;
        sideSel.onchange = () => { bar.side = sideSel.value; drawAll(); };

        const lenVal = HL.h('span', { class: 'badge small' }, bar.length + '%');
        const lenInp = HL.h('input', { type: 'range', min: 20, max: 100, step: 5, class: 'input' });
        lenInp.value = bar.length;
        lenInp.oninput = () => {
          bar.length = Number(lenInp.value);
          lenVal.textContent = bar.length + '%';
          drawAll();
        };

        const thVal = HL.h('span', { class: 'badge small' }, bar.thickness + '%');
        const thInp = HL.h('input', { type: 'range', min: 5, max: 25, step: 1, class: 'input' });
        thInp.value = bar.thickness;
        thInp.oninput = () => {
          bar.thickness = Number(thInp.value);
          thVal.textContent = bar.thickness + '%';
          drawAll();
        };

        const labInp = HL.h('input', { class: 'input', type: 'text', maxlength: 20 });
        labInp.value = bar.label;
        labInp.oninput = () => { bar.label = labInp.value; drawAll(); };

        kids.push(HL.h('div', { class: 'grid cols-2', style: { marginTop: '10px' } }, [
          HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Сторона'), sideSel]),
          HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Надпись'), labInp]),
          HL.h('div', { class: 'field' }, [HL.h('label', {}, ['Длина ', lenVal]), lenInp]),
          HL.h('div', { class: 'field' }, [HL.h('label', {}, ['Толщина ', thVal]), thInp]),
        ]));
      }
      barCard.appendChild(HL.h('div', {}, kids));
    }

    // ---- Свойства выбранного стола ----
    const propsCard = HL.h('div', { class: 'card', style: { marginTop: '12px' } });
    root.appendChild(propsCard);

    function renderProps() {
      propsCard.innerHTML = '';
      if (selected == null) {
        propsCard.appendChild(HL.h('p', { class: 'muted center', style: { margin: 0 } },
          'Нажмите на стол, чтобы изменить его свойства.'));
        return;
      }
      const t = state.find(x => x.table_number === selected);
      if (!t) { selected = null; return renderProps(); }

      const gameChk = HL.h('input', { type: 'checkbox' });
      gameChk.checked = t.is_game;
      gameChk.onchange = () => { t.is_game = gameChk.checked; drawAll(); };

      const labelInp = HL.h('input', {
        class: 'input', type: 'text', maxlength: 40, placeholder: 'например: у окна',
      });
      labelInp.value = t.label;
      labelInp.oninput = () => { t.label = labelInp.value; drawAll(); };

      propsCard.appendChild(HL.h('div', {}, [
        HL.h('h2', { style: { marginTop: 0 } }, 'Стол №' + t.table_number),
        HL.h('div', { class: 'grid cols-2' }, [
          HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Подпись'), labelInp]),
          HL.h('div', { class: 'field' }, [
            HL.h('label', {}, 'Тип стола'),
            HL.h('label', {
              style: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '10px 0' },
            }, [gameChk, HL.h('span', {}, '🎮 Игровой (лимит сессии)')]),
          ]),
        ]),
      ]));
    }

    // ---- Отрисовка ----
    function drawAll() {
      floor.innerHTML = '';
      floor.appendChild(guideV);
      floor.appendChild(guideH);
      if (bar.enabled) floor.appendChild(makeBarEl(bar));

      for (const t of state) {
        const el = HL.h('div', {
          class: 'tbl free' + (t.is_game ? ' game' : '') + (t.table_number === selected ? ' sel' : ''),
          style: { left: t.pos_x + '%', top: t.pos_y + '%' },
        }, [
          HL.h('div', { class: 'tbl-num' }, String(t.table_number)),
          t.label ? HL.h('div', { class: 'tbl-name' }, t.label) : null,
          t.is_game ? HL.h('div', { class: 'tbl-badge' }, '🎮') : null,
        ]);
        makeDraggable(el, t);
        floor.appendChild(el);
      }
    }

    function makeBarEl(b) {
      const len = Math.max(10, Math.min(100, Number(b.length) || 80));
      const th = Math.max(4, Math.min(25, Number(b.thickness) || 9));
      const st = { position: 'absolute' };
      if (b.side === 'top' || b.side === 'bottom') {
        st.left = ((100 - len) / 2) + '%';
        st.width = len + '%';
        st.height = th + '%';
        st[b.side] = '0';
      } else {
        st.top = ((100 - len) / 2) + '%';
        st.height = len + '%';
        st.width = th + '%';
        st[b.side] = '0';
      }
      const vertical = b.side === 'left' || b.side === 'right';
      return HL.h('div', { class: 'floor-bar' + (vertical ? ' vertical' : ''), style: st }, [
        HL.h('span', {}, b.label || 'БАР'),
      ]);
    }

    // Магнитная привязка: сначала ровняем по соседям, иначе — по сетке 5%
    function snapPos(t, x, y) {
      if (!snapEnabled) {
        guideV.classList.add('hidden');
        guideH.classList.add('hidden');
        return [Math.max(4, Math.min(96, x)), Math.max(4, Math.min(96, y))];
      }
      let sx = x, sy = y, alignedX = null, alignedY = null;

      for (const o of state) {
        if (o.table_number === t.table_number) continue;
        if (alignedX === null && Math.abs(o.pos_x - x) <= ALIGN_TOL) { sx = o.pos_x; alignedX = o.pos_x; }
        if (alignedY === null && Math.abs(o.pos_y - y) <= ALIGN_TOL) { sy = o.pos_y; alignedY = o.pos_y; }
      }
      if (alignedX === null) sx = Math.round(x / SNAP) * SNAP;
      if (alignedY === null) sy = Math.round(y / SNAP) * SNAP;

      if (alignedX !== null) { guideV.style.left = alignedX + '%'; guideV.classList.remove('hidden'); }
      else guideV.classList.add('hidden');
      if (alignedY !== null) { guideH.style.top = alignedY + '%'; guideH.classList.remove('hidden'); }
      else guideH.classList.add('hidden');

      return [Math.max(4, Math.min(96, sx)), Math.max(4, Math.min(96, sy))];
    }

    function makeDraggable(el, t) {
      let dragging = false, moved = false;
      const start = (e) => { dragging = true; moved = false; el.classList.add('dragging'); e.preventDefault(); };
      const move = (e) => {
        if (!dragging) return;
        moved = true;
        const pt = e.touches ? e.touches[0] : e;
        const r = floor.getBoundingClientRect();
        const rawX = ((pt.clientX - r.left) / r.width) * 100;
        const rawY = ((pt.clientY - r.top) / r.height) * 100;
        const sp = snapPos(t, rawX, rawY);
        t.pos_x = sp[0]; t.pos_y = sp[1];
        el.style.left = sp[0] + '%';
        el.style.top = sp[1] + '%';
      };
      const end = () => {
        if (!dragging) return;
        dragging = false;
        el.classList.remove('dragging');
        guideV.classList.add('hidden');
        guideH.classList.add('hidden');
        if (!moved) { selected = t.table_number; drawAll(); renderProps(); }
      };
      el.addEventListener('mousedown', start);
      el.addEventListener('touchstart', start, { passive: false });
      document.addEventListener('mousemove', move);
      document.addEventListener('touchmove', move, { passive: false });
      document.addEventListener('mouseup', end);
      document.addEventListener('touchend', end);
    }

    // ---- Кнопки ----
    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '12px' } }, [
      HL.h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        HL.h('button', {
          class: 'btn', type: 'button',
          onClick: async () => {
            try {
              await HL.api('/api/admin/tables/layout', { method: 'PUT', body: { tables: state, bar } });
              HL.ok('Схема сохранена');
            } catch (e) { HL.err(e.message); }
          },
        }, '💾 Сохранить схему'),
        HL.h('button', {
          class: 'btn alt', type: 'button',
          onClick: () => {
            const n = state.length;
            if (!n) return;
            const cols = Math.ceil(Math.sqrt(n));
            const rows = Math.ceil(n / cols);
            // Не залезаем под бар
            let top = 12, bottom = 88, left = 10, right = 90;
            if (bar.enabled) {
              const th = bar.thickness + 8;
              if (bar.side === 'top') top = Math.max(top, th);
              if (bar.side === 'bottom') bottom = Math.min(bottom, 100 - th);
              if (bar.side === 'left') left = Math.max(left, th);
              if (bar.side === 'right') right = Math.min(right, 100 - th);
            }
            state.forEach((t, i) => {
              const r = Math.floor(i / cols), c = i % cols;
              const x = cols > 1 ? left + (c / (cols - 1)) * (right - left) : (left + right) / 2;
              const y = rows > 1 ? top + (r / (rows - 1)) * (bottom - top) : (top + bottom) / 2;
              t.pos_x = Math.round(x / SNAP) * SNAP;
              t.pos_y = Math.round(y / SNAP) * SNAP;
            });
            drawAll();
            HL.toast('Столы выровнены по сетке');
          },
        }, '⊞ Выровнять сеткой'),
      ]),
    ]));

    renderBarCard();
    drawAll();
    renderProps();
  }


  // ==========================================================================
  // ДАННЫЕ (Excel + бэкап)
  // ==========================================================================
  function renderData(root) {
    root.innerHTML = '';

    // ---- Бэкап ----
    root.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('h2', {}, '💾 Резервная копия базы'),
      HL.h('p', { class: 'muted' },
        'Файл .db содержит ВСЮ историю: гостей, посещения, миксы, оценки, комментарии, сотрудников, логи. '
        + 'Регулярно скачивайте и храните в облаке или на другом устройстве.'),
      HL.h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        HL.h('button', {
          class: 'btn', type: 'button',
          onClick: async () => {
            try {
              const res = await fetch('/api/admin/backup/download', { credentials: 'same-origin' });
              if (!res.ok) throw new Error('Ошибка ' + res.status);
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              const ts = new Date().toISOString().slice(0,16).replace(/[T:]/g, '-');
              a.href = url; a.download = `hookah-backup-${ts}.db`;
              document.body.appendChild(a); a.click();
              setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
              HL.ok('Бэкап скачан');
              loadBackupList();
            } catch (e) { HL.err(e.message); }
          }
        }, '⬇ Скачать свежий бэкап сейчас'),
      ]),
    ]));

    // ---- Восстановление ----
    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px', borderColor: '#f87171' } }, [
      HL.h('h2', { style: { color: '#f87171' } }, '♻ Восстановление из файла'),
      HL.h('p', { class: 'muted' }, [
        '⚠️ ВНИМАНИЕ: заменит ТЕКУЩУЮ базу данных содержимым выбранного .db файла. ',
        HL.h('b', {}, 'Текущая база будет автоматически сохранена как pre-restore-* перед заменой.'),
        ' После загрузки приложение перезапустится.',
      ]),
      (() => {
        const inp = HL.h('input', { type: 'file', accept: '.db', class: 'input' });
        const btn = HL.h('button', {
          class: 'btn', type: 'button', disabled: true,
          style: { background: 'linear-gradient(135deg, #ef4444, #b91c1c)', marginTop: '8px' },
        }, '♻ Восстановить БД из выбранного файла');
        inp.addEventListener('change', () => { btn.disabled = !inp.files[0]; });
        btn.addEventListener('click', async () => {
          if (!inp.files[0]) return;
          const name = inp.files[0].name;
          if (!confirm(`Заменить текущую БД содержимым файла «${name}»?\n\nДействие необратимо (защитный бэкап будет создан автоматически).`)) return;
          btn.disabled = true; btn.textContent = 'Восстанавливаем…';
          const fd = new FormData(); fd.append('file', inp.files[0]);
          try {
            const r = await HL.api('/api/admin/backup/restore', { method: 'POST', body: fd });
            HL.ok(`Успех. Приложение перезапускается. Защитный бэкап: ${r.safety_backup}`);
            setTimeout(() => location.reload(), 4000);
          } catch (e) {
            HL.err(e.message);
            btn.disabled = false; btn.textContent = '♻ Восстановить БД из выбранного файла';
          }
        });
        return HL.h('div', {}, [inp, btn]);
      })(),
    ]));

    // ---- Список бэкапов на сервере ----
    const backupsCard = HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, '📁 Бэкапы, сохранённые на сервере'),
      HL.h('p', { class: 'muted' }, 'Сюда попадают автоматические защитные копии и все ручные бэкапы.'),
    ]);
    root.appendChild(backupsCard);
    async function loadBackupList() {
      const existing = backupsCard.querySelector('.backup-table');
      if (existing) existing.remove();
      let list = [];
      try { list = await HL.api('/api/admin/backup/list'); }
      catch (e) { backupsCard.appendChild(HL.h('div', { class: 'muted' }, e.message)); return; }
      if (!list.length) {
        backupsCard.appendChild(HL.h('div', { class: 'muted center backup-table' }, 'Пока нет сохранённых файлов.'));
        return;
      }
      const table = HL.h('table', { class: 'backup-table', style: { width: '100%', marginTop: '8px' } });
      table.innerHTML = '<thead><tr><th>Файл</th><th>Размер</th><th>Создан</th><th></th></tr></thead>';
      const tbody = HL.h('tbody');
      for (const f of list) {
        tbody.appendChild(HL.h('tr', {}, [
          HL.h('td', {}, f.name),
          HL.h('td', {}, (f.size / 1024).toFixed(1) + ' КБ'),
          HL.h('td', {}, HL.fmtDateTimeInTz(f.mtime)),
          HL.h('td', {}, HL.h('a', {
            class: 'btn ghost small',
            href: `/api/admin/backup/file/${encodeURIComponent(f.name)}`,
            download: f.name,
          }, '⬇')),
        ]));
      }
      table.appendChild(tbody);
      backupsCard.appendChild(table);
    }
    loadBackupList();

    // ---- Excel ----
    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, '📊 Excel'),
      HL.h('p', { class: 'muted' }, 'Экспорт всех гостей, посещений, сотрудников и табаков в .xlsx. Или импорт гостей из файла.'),
      HL.h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        HL.h('button', {
          class: 'btn alt', type: 'button',
          onClick: async () => {
            try {
              const res = await fetch('/api/admin/export/excel', { credentials: 'same-origin' });
              if (!res.ok) throw new Error('Ошибка ' + res.status);
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url; a.download = 'hookah-export.xlsx';
              document.body.appendChild(a); a.click();
              setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
            } catch (e) { HL.err(e.message); }
          }
        }, '⬇ Скачать Excel'),
      ]),
      HL.h('div', { style: { marginTop: '12px' } }, [
        HL.h('label', { class: 'muted', style: { display: 'block', marginBottom: '6px' } },
          'Импорт гостей: файл со столбцами «Телефон», «Ник» и опционально «Внутреннее имя»'),
        (() => {
          const inp = HL.h('input', { type: 'file', accept: '.xlsx,.xls', class: 'input' });
          inp.addEventListener('change', async () => {
            if (!inp.files[0]) return;
            const fd = new FormData(); fd.append('file', inp.files[0]);
            try {
              const r = await HL.api('/api/admin/import/excel', { method: 'POST', body: fd });
              HL.ok(`Импортировано: ${r.imported}, пропущено: ${r.skipped}`);
            } catch (e) { HL.err(e.message); }
          });
          return inp;
        })(),
      ]),
    ]));
  }

  // ==========================================================================
  // НАСТРОЙКИ
  // ==========================================================================
  const GRADIENT_PRESETS = [
    { id: 'orange-sunset', name: 'Оранжевый закат', start: '#f59e0b', middle: '#f97316', end: '#ea580c' },
    { id: 'purple-pink', name: 'Фиолетовый закат', start: '#6d28d9', middle: '#ec4899', end: '#f97316' },
    { id: 'cyan-purple', name: 'Космос',            start: '#0ea5e9', middle: '#6366f1', end: '#a855f7' },
    { id: 'emerald-cyan', name: 'Мята-океан',       start: '#10b981', middle: '#06b6d4', end: '#3b82f6' },
    { id: 'orange-red', name: 'Огонь',              start: '#f59e0b', middle: '#f97316', end: '#dc2626' },
    { id: 'rose-fuchsia', name: 'Роза',             start: '#f43f5e', middle: '#e11d48', end: '#a21caf' },
    { id: 'gold-black', name: 'Золото',             start: '#fbbf24', middle: '#d97706', end: '#78350f' },
    { id: 'blue-teal', name: 'Море',                start: '#1e40af', middle: '#0891b2', end: '#0d9488' },
    { id: 'lime-cyan', name: 'Свежесть',            start: '#84cc16', middle: '#22d3ee', end: '#3b82f6' },
    { id: 'mono-graphite', name: 'Графит',          start: '#525252', middle: '#404040', end: '#171717' },
  ];

  // ==========================================================================
  // ⚠️ ОШИБКИ — гости, отмеченные мастером как отсутствующие в зале
  // ==========================================================================
  async function renderSecurity(root) {
    root.innerHTML = '<div class="card"><p class="muted">Загрузка…</p></div>';
    let data;
    try { data = await HL.api('/api/admin/fraud-reports'); }
    catch (e) {
      root.innerHTML = '';
      root.appendChild(HL.h('div', { class: 'card' }, 'Ошибка: ' + e.message));
      return;
    }
    root.innerHTML = '';

    root.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('h2', { style: { marginTop: 0 } }, '⚠️ Отметки «Ошибка»'),
      HL.h('p', { class: 'muted' },
        'Здесь появляются случаи, когда кальянный мастер отметил гостя как '
        + 'отсутствующего в заведении — например, если кто-то заходит в свой профиль '
        + 'удалённо, не находясь в зале. Для каждого случая видны данные гостя и стол.'),
    ]));

    if (!data.items.length) {
      root.appendChild(HL.h('div', { class: 'card' }, [
        HL.h('p', { class: 'muted center', style: { margin: 0 } },
          'Пока отметок нет. Это хорошо 🙂'),
      ]));
      return;
    }

    for (const it of data.items) {
      root.appendChild(HL.h('div', { class: 'card compact', style: { borderLeft: '3px solid #f87171' } }, [
        HL.h('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '6px' } }, [
          HL.h('div', {}, [
            HL.h('b', { style: { fontSize: '15px' } }, it.guest_nickname || 'Гость'),
            it.guest_internal_name
              ? HL.h('span', { class: 'dim', style: { fontSize: '12px' } }, ' · ' + it.guest_internal_name)
              : null,
          ]),
          HL.h('span', { class: 'badge', style: { color: '#f87171', borderColor: '#f87171' } },
            'Стол №' + (it.table ?? '—')),
        ]),
        HL.h('div', { style: { fontSize: '13px', marginTop: '6px' } }, [
          HL.h('span', { class: 'dim' }, 'Телефон: '),
          HL.h('b', {}, it.guest_phone || '—'),
        ]),
        HL.h('div', { class: 'dim', style: { fontSize: '12px', marginTop: '4px' } },
          `Всего визитов: ${it.guest_total_visits ?? '—'} · `
          + `кальянов в этот раз: ${it.had_hookahs ?? 0}`),
        it.note
          ? HL.h('div', {
              style: {
                fontSize: '13px', marginTop: '6px', fontStyle: 'italic',
                background: 'var(--surface-2)', padding: '6px 8px', borderRadius: '8px',
              },
            }, '«' + it.note + '»')
          : null,
        HL.h('div', { class: 'dim', style: { fontSize: '11px', marginTop: '6px' } },
          `Отметил: ${it.reported_by || '—'} · `
          + HL.fmtDateTimeInTz(it.created_at)
          + (it.scanned_at ? ` · вход в ${HL.fmtTimeOnlyInTz(it.scanned_at)}` : '')),
      ]));
    }
  }

  async function renderSettings(root) {
    root.innerHTML = '';
    let s;
    try { s = await HL.api('/api/admin/settings'); }
    catch (e) { root.appendChild(HL.h('div', { class: 'card' }, e.message)); return; }

    const inputs = {};
    function field(key, label, big = false) {
      const wrap = HL.h('div', { class: 'field' }, [HL.h('label', {}, label)]);
      const el = big
        ? HL.h('textarea', { class: 'input' })
        : HL.h('input', { class: 'input', type: 'text' });
      el.value = s[key] || '';
      inputs[key] = el;
      wrap.appendChild(el);
      return wrap;
    }

    const themeSel = HL.h('select');
    themeSel.appendChild(HL.h('option', { value: 'dark' }, 'Тёмная'));
    themeSel.appendChild(HL.h('option', { value: 'light' }, 'Светлая'));
    themeSel.value = s.theme || 'dark';
    inputs.theme = themeSel;

    root.appendChild(HL.h('div', { class: 'card' }, [
      HL.h('h2', {}, 'Внешний вид'),
      HL.h('div', { class: 'grid cols-2' }, [
        field('lounge_name', 'Название заведения'),
        HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Тема'), themeSel]),
      ]),
    ]));

    // ----- Градиент интерфейса -----
    const startInp = HL.h('input', { type: 'color', style: { height: '46px', padding: '4px' } });
    startInp.value = s.gradient_start || '#6d28d9';
    inputs.gradient_start = startInp;

    const midInp = HL.h('input', { type: 'color', style: { height: '46px', padding: '4px' } });
    midInp.value = s.gradient_middle || '#ec4899';
    inputs.gradient_middle = midInp;

    const endInp = HL.h('input', { type: 'color', style: { height: '46px', padding: '4px' } });
    endInp.value = s.gradient_end || '#f97316';
    inputs.gradient_end = endInp;

    const presetIdInp = HL.h('input', { type: 'hidden' });
    presetIdInp.value = s.gradient_preset || '';
    inputs.gradient_preset = presetIdInp;

    const previewBar = HL.h('div', {
      style: {
        height: '54px', borderRadius: '12px', marginTop: '10px',
        border: '1px solid var(--border)',
      }
    });
    const updatePreview = () => {
      previewBar.style.background = `linear-gradient(135deg, ${startInp.value} 0%, ${midInp.value} 60%, ${endInp.value} 100%)`;
    };
    [startInp, midInp, endInp].forEach(inp => inp.addEventListener('input', () => {
      updatePreview();
      presetIdInp.value = 'custom';
      renderPresets();
    }));

    const presetsGrid = HL.h('div', { class: 'preset-grid' });
    function renderPresets() {
      presetsGrid.innerHTML = '';
      for (const p of GRADIENT_PRESETS) {
        const tile = HL.h('div', {
          class: 'preset' + (p.id === presetIdInp.value ? ' active' : ''),
          style: { background: `linear-gradient(135deg, ${p.start} 0%, ${p.middle} 60%, ${p.end} 100%)` },
          onClick: () => {
            startInp.value = p.start; midInp.value = p.middle; endInp.value = p.end;
            presetIdInp.value = p.id;
            updatePreview();
            renderPresets();
          },
        }, p.name);
        presetsGrid.appendChild(tile);
      }
    }
    renderPresets();
    updatePreview();

    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, 'Градиент интерфейса'),
      HL.h('p', { class: 'muted', style: { marginTop: 0 } },
        'Выберите готовый пресет или задайте цвета вручную. Изменения видны сразу после сохранения.'),
      presetsGrid,
      HL.h('div', { class: 'grid cols-3', style: { marginTop: '14px' } }, [
        HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Начало'), startInp]),
        HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Середина'), midInp]),
        HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Конец'), endInp]),
      ]),
      HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Превью'), previewBar]),
    ]));

    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, 'Надписи на странице гостя'),
      field('guest_welcome_title', 'Заголовок приветствия'),
      field('guest_welcome_subtitle', 'Подзаголовок'),
      field('guest_history_title', 'Заголовок истории'),
      field('guest_empty_history', 'Текст для пустой истории'),
      field('guest_cabinet_label', 'Название «кабинета»'),
    ]));

    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, 'Прочее'),
      HL.h('div', { class: 'grid cols-2' }, [
        field('timezone', 'Таймзона (напр. Asia/Vladivostok)'),
        field('rating_prompt_minutes', 'Через сколько минут просить оценку'),
        field('game_table_minutes', 'Лимит игрового стола (минуты)'),
        field('backup_hour', 'Час автобэкапа (0–23)'),
      ]),
    ]));

    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('button', {
        class: 'btn full',
        onClick: async () => {
          const body = {};
          for (const [k, el] of Object.entries(inputs)) body[k] = el.value;
          try {
            await HL.api('/api/admin/settings', { method: 'PUT', body });
            HL.ok('Настройки сохранены');
            HL.applyTheme(body.theme);
            HL.applyGradient(body);
            HL.settings = { ...HL.settings, ...body };
            HL.el('#lounge-name').textContent = body.lounge_name || 'Кальянная';
          } catch (e) { HL.err(e.message); }
        }
      }, 'Сохранить настройки'),
    ]));

    // Смена пароля
    root.appendChild(HL.h('div', { class: 'card', style: { marginTop: '14px' } }, [
      HL.h('h2', {}, 'Смена пароля администратора'),
      (() => {
        const oldP = HL.h('input', { class: 'input', type: 'password', placeholder: 'Старый пароль' });
        const newP = HL.h('input', { class: 'input', type: 'password', placeholder: 'Новый пароль (мин. 4 символа)' });
        const btn = HL.h('button', {
          class: 'btn',
          onClick: async () => {
            try {
              await HL.api('/api/admin/change-password', { method: 'POST', body: { old: oldP.value, new: newP.value } });
              HL.ok('Пароль изменён');
              oldP.value = ''; newP.value = '';
            } catch (e) { HL.err(e.message); }
          }
        }, 'Сменить пароль');
        return HL.h('div', { class: 'grid cols-2' }, [
          HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Старый'), oldP]),
          HL.h('div', { class: 'field' }, [HL.h('label', {}, 'Новый'), newP]),
          HL.h('div', { style: { gridColumn: '1 / -1' } }, btn),
        ]);
      })(),
    ]));
  }
})();
