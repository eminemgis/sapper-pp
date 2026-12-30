// SaPper+ — cloud account, sync status and leaderboard UI.
// Pure DOM module: reads Sapper.cloud state and renders modals; no game state.
(function () {
  'use strict';
  const Sapper = window.Sapper;
  const C = Sapper.core;
  const Cloud = Sapper.cloud;
  const $ = id => document.getElementById(id);

  // ---------- Cloud account / sync / leaderboard UI ----------
  let leaderboardBoard = 'classic-easy';
  let leaderboardToken = 0;

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function leaderboardTabs() {
    return [
      ['classic-easy', 'Лёгкий'],
      ['classic-mid', 'Средний'],
      ['classic-hard', 'Сложный'],
      ['run', 'Забег'],
      ['daily-' + C.dateKey(), 'Сегодня']
    ];
  }

  function renderLeaderboardTabs() {
    const wrap = $('leaderboardTabs');
    if (!wrap) return;
    wrap.textContent = '';
    const tabs = leaderboardTabs();
    if (!tabs.some(t => t[0] === leaderboardBoard)) leaderboardBoard = tabs[0][0];
    tabs.forEach(([key, label]) => {
      const btn = makeEl('button', key === leaderboardBoard ? 'on' : '', label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        if (leaderboardBoard === key) return;
        leaderboardBoard = key;
        renderLeaderboardTabs();
        loadLeaderboard();
      });
      wrap.appendChild(btn);
    });
  }

  function renderLeaderboardRows(rows) {
    const body = $('leaderboardBody');
    body.textContent = '';
    const st = Cloud ? Cloud.getState() : null;
    const myUid = st && st.user ? st.user.uid : '';
    if (!rows.length) {
      const empty = makeEl('p', null, 'Пока в этом рейтинге никого нет. Победите и войдите через «☁️ Облако», чтобы попасть в список.');
      body.appendChild(empty);
      return;
    }
    const table = makeEl('table', 'stats-table leaderboard-table');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['№', 'Игрок', 'Очки', 'Время'].forEach(label => {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    rows.forEach((row, index) => {
      const tr = document.createElement('tr');
      if (row.uid === myUid) tr.className = 'me';
      const rank = makeEl('td', null, String(index + 1));
      const name = makeEl('td', 'name', row.name + (row.uid === myUid ? ' (вы)' : ''));
      const score = makeEl('td', null, String(row.score));
      const time = makeEl('td', null, row.time > 0 ? C.fmtTime(row.time) : '—');
      tr.appendChild(rank); tr.appendChild(name); tr.appendChild(score); tr.appendChild(time);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    body.appendChild(table);
  }

  async function loadLeaderboard() {
    const body = $('leaderboardBody');
    if (!body) return;
    const token = ++leaderboardToken;
    body.textContent = '';
    body.appendChild(makeEl('p', null, 'Загрузка рейтинга…'));
    if (!Cloud) {
      body.textContent = '';
      body.appendChild(makeEl('p', 'cloud-status err', 'Облачный модуль не загружен.'));
      return;
    }
    try {
      const rows = await Cloud.fetchLeaderboard(leaderboardBoard);
      if (token !== leaderboardToken) return;
      renderLeaderboardRows(rows);
    } catch (err) {
      if (token !== leaderboardToken) return;
      body.textContent = '';
      body.appendChild(makeEl('p', 'cloud-status err', err && err.message ? err.message : String(err)));
    }
  }

  function openLeaderboard() {
    $('leaderboardOverlay').classList.add('show');
    if (leaderboardBoard.indexOf('daily-') === 0) leaderboardBoard = 'daily-' + C.dateKey();
    renderLeaderboardTabs();
    loadLeaderboard();
  }

  function renderCloud(errorText) {
    const body = $('cloudBody');
    if (!body || !Cloud) return;
    const st = Cloud.getState();
    body.textContent = '';

    if (!st.configured) {
      body.appendChild(makeEl('p', 'cloud-status err', 'Firebase не настроен: нет js/firebase-config.js.'));
      return;
    }
    if (st.fileProtocol) {
      body.appendChild(makeEl('p', 'cloud-status', 'Локальный запуск (file://): игра и рекорды работают как раньше, а вход, синхронизация и рейтинг доступны на опубликованном сайте по http(s).'));
    }
    if (errorText && errorText !== st.message) {
      body.appendChild(makeEl('p', 'cloud-status err', errorText));
    }

    if (st.status === 'unavailable') {
      if (!st.fileProtocol && st.message && st.message !== errorText) body.appendChild(makeEl('p', 'cloud-status err', st.message));
      if (!st.fileProtocol) {
        const retryBtn = makeEl('button', null, 'Повторить подключение');
        retryBtn.addEventListener('click', async () => {
          retryBtn.disabled = true;
          retryBtn.textContent = 'Подключение…';
          await Cloud.retry();
          renderCloud();
        });
        body.appendChild(retryBtn);
      }
      return;
    }

    if (!st.available) {
      body.appendChild(makeEl('p', null, 'Загрузка Firebase…'));
      return;
    }

    if (!st.user) {
      body.appendChild(makeEl('p', null, 'Войдите через Google, чтобы синхронизировать рекорды, статистику, достижения, ежедневные результаты, историю партий, тренажёр и вызовы между устройствами. Рейтинг можно смотреть и без входа.'));
      if (st.message) body.appendChild(makeEl('p', 'cloud-status err', st.message));
      const signInBtn = makeEl('button', 'primary', 'Войти через Google');
      signInBtn.addEventListener('click', async () => {
        signInBtn.disabled = true;
        signInBtn.textContent = 'Вход…';
        try {
          await Cloud.signInGoogle();
          renderCloud();
        } catch (err) {
          renderCloud(err && err.message ? err.message : String(err));
        }
      });
      body.appendChild(signInBtn);
      return;
    }

    const who = st.user.email || st.user.name || 'Google-аккаунт';
    body.appendChild(makeEl('p', 'cloud-status ok', 'Вы вошли: ' + who));
    if (st.syncing) {
      body.appendChild(makeEl('p', 'cloud-status', 'Синхронизация…'));
    } else if (st.status === 'error') {
      body.appendChild(makeEl('p', 'cloud-status err', st.message || 'Ошибка синхронизации.'));
    } else if (st.status === 'synced') {
      const at = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
      body.appendChild(makeEl('p', 'cloud-status ok', 'Прогресс синхронизирован' + (at ? ' в ' + at : '') + '.'));
    } else {
      body.appendChild(makeEl('p', 'cloud-status', 'Ожидание синхронизации…'));
    }

    const nickRow = makeEl('div', 'cloud-row');
    const nickLabel = makeEl('label', null, 'Имя в рейтинге:');
    nickLabel.htmlFor = 'cloudNickname';
    const nickInput = document.createElement('input');
    nickInput.type = 'text';
    nickInput.id = 'cloudNickname';
    nickInput.maxLength = 24;
    nickInput.placeholder = 'Игрок';
    nickInput.value = st.nickname;
    const saveNick = makeEl('button', null, 'Сохранить имя');
    saveNick.addEventListener('click', async () => {
      saveNick.disabled = true;
      saveNick.textContent = 'Сохранение…';
      try {
        await Cloud.setNickname(nickInput.value);
        renderCloud();
      } catch (err) {
        renderCloud(err && err.message ? err.message : String(err));
      }
    });
    nickInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); saveNick.click(); }
    });
    nickRow.appendChild(nickLabel);
    nickRow.appendChild(nickInput);
    nickRow.appendChild(saveNick);
    body.appendChild(nickRow);

    body.appendChild(makeEl('p', null, 'Синхронизируются рекорды, статистика, достижения, ежедневные результаты, история последних партий, тренажёр и вызовы. Текущая незавершённая партия и настройки звука/вида остаются на устройстве.'));

    const actions = makeEl('div', 'cloud-actions');
    const syncBtn = makeEl('button', 'primary', 'Синхронизировать сейчас');
    syncBtn.disabled = !!st.syncing;
    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = 'Синхронизация…';
      try {
        await Cloud.syncNow();
        renderCloud();
      } catch (err) {
        renderCloud(err && err.message ? err.message : String(err));
      }
    });
    const outBtn = makeEl('button', null, 'Выйти');
    outBtn.addEventListener('click', async () => {
      outBtn.disabled = true;
      try {
        await Cloud.signOut();
        renderCloud();
      } catch (err) {
        renderCloud(err && err.message ? err.message : String(err));
      }
    });
    actions.appendChild(syncBtn);
    actions.appendChild(outBtn);
    body.appendChild(actions);
  }

  function openCloud() {
    $('cloudOverlay').classList.add('show');
    renderCloud();
  }

  function updateCloudButton() {
    if (!Cloud) return;
    const st = Cloud.getState();
    const quick = $('cloudQuickBtn');
    if (!quick) return;
    const error = st.user && st.status === 'error';
    quick.classList.toggle('on', !!(st.user && !error));
    quick.classList.toggle('err', !!error);
    const label = st.user
      ? (st.syncing ? 'Облако: синхронизация…' : (error ? 'Облако: ошибка синхронизации' : 'Облако: вход выполнен'))
      : 'Облако: вход и синхронизация';
    quick.title = label;
    quick.setAttribute('aria-label', label);
  }

  Sapper.cloudUI = { openCloud, renderCloud, updateCloudButton, openLeaderboard, loadLeaderboard };
})();
