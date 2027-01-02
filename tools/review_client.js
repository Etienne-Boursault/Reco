(() => {
  // Gate anti-double-init (listeners délégués sans namespace, cf. #37).
  if (window.__recoClientInit) return;
  window.__recoClientInit = true;

  // Helper : exécute fn dès que le DOM est prêt (déduplique 6 patterns).
  function initOnReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  // --- TOAST ---
  // Toast bas-droite, auto-disparait après 4s.
  function toast(message, kind) {
    const zone = document.getElementById('toast-zone');
    if (!zone) return;
    const el = document.createElement('div');
    el.className = 'toast toast-' + (kind || 'info');
    el.textContent = message;
    zone.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 4000);
  }

  // Toast d'annulation : confirme une décision de /doutes ET propose « ↩ Annuler »
  // (POST /undo-save → restaure la reco côté serveur, puis reload pour la ré-
  // afficher). Reste 9 s à l'écran (le temps de réagir à une erreur de clic).
  // Retour utilisateur 2026-07-24.
  function undoToast(message) {
    const zone = document.getElementById('toast-zone');
    if (!zone) return;
    // La pile d'annulation du serveur est unique (dernier entré, premier
    // sorti) : seul le toast le plus récent annule la bonne décision.
    zone.querySelectorAll('.toast-undo').forEach((t) => t.remove());
    const el = document.createElement('div');
    el.className = 'toast toast-success toast-undo';
    const span = document.createElement('span');
    span.textContent = message;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = '↩ Annuler';
    let done = false, garde = false;
    btn.addEventListener('click', async () => {
      if (done) return;
      done = true; garde = true;  // rien ne retire la notification pendant la requête
      btn.disabled = true;
      try {
        const r = await fetch('/undo-save', {
          method: 'POST',
          headers: { 'Accept': 'application/json' },
          body: new URLSearchParams({}),
        });
        const data = await r.json();
        if (!data.restored) { toast(data.message || 'Rien à annuler.', data.kind === 'error' ? 'error' : 'warning');
          if (data.kind === 'error') { done = false; btn.disabled = false; } else el.remove(); return; }  // un échec se rejoue
        // Page épisode (mode focus) : on remet la carte en place et on y
        // revient, sans recharger. Ailleurs (/doutes), la reco rétablie
        // réapparaît dans la file au rechargement.
        if (window.location.pathname === '/ep' && data.reco_id) {
          const c = await fetch('/card?id=' + encodeURIComponent(data.reco_id));
          if (c.ok) {
            replaceCard(data.reco_id, await c.text());
            suivreRattachements(data, null);
            document.dispatchEvent(new CustomEvent('reco:restored', { detail: { id: data.reco_id } }));
            el.remove();
            toast('Décision annulée : la reco est de retour.', 'success');
            return;
          }
        }
        window.location.reload();
      } catch (err) {
        toast('Erreur réseau : ' + err.message, 'error'); done = false; btn.disabled = false;
      }
    });
    el.appendChild(span);
    el.appendChild(btn);
    zone.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { if (garde) return;
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 9000);
  }

  // --- REPLACE CARD / AJAX ---
  // 2b : un choix, une décision, une correction ou une annulation change les encadrés de rattachement de l'épisode.
  const suivreRattachements = (data, soi) => Object.entries(data.rattachements || {}).forEach(([id, bloc]) => {
    const ancien = document.querySelector('[data-rattachement-de="' + CSS.escape(id) + '"]');
    if (ancien && (id === soi || (!ancien.dataset.modifie && !ancien.contains(document.activeElement)))) ancien.outerHTML = bloc;
  });  // un encadré en cours de saisie garde le choix de l'éditeur
  document.addEventListener('input', (e) => { const f = e.target.closest && e.target.closest('[data-rattachement-de]'); if (!f) return; f.dataset.modifie = '1'; const a = f.querySelector('input[name="autre"]'); if (e.target === a) { const r = f.querySelector('input[name="choix"][value="autre"]'); if (r) r.checked = true; } else if (a && e.target.name === 'choix' && e.target.value !== 'autre') a.value = ''; });
  // Remplace la carte (li.row) qui contient la reco_id par le HTML reçu.
  // La carte DOIT n'utiliser QUE des listeners délégués sur document — un
  // attachement direct est perdu au remplacement.
  function replaceCard(reco_id, html) {
    if (!html) return;
    const current = document.querySelector('input[name="id"][value="' + CSS.escape(reco_id) + '"]:not([data-rattachement])');
    const li = current && current.closest('li.row');
    if (!li) return;
    const tmpl = document.createElement('template');
    tmpl.innerHTML = html.trim();
    const fresh = tmpl.content.firstElementChild;
    if (fresh) {
      // Préserve l'index d'origine (tri #2) sinon la carte remplacée après
      // une édition AJAX retomberait en tête de l'ordre chronologique.
      if (li.dataset.origIdx !== undefined && fresh.dataset) {
        fresh.dataset.origIdx = li.dataset.origIdx;
      }
      // La carte active le reste : en mode focus, c'est la seule visible.
      if (li.classList.contains('active')) fresh.classList.add('active');
      li.replaceWith(fresh);
      document.dispatchEvent(new CustomEvent('reco:replaced', { detail: { li: fresh } }));
    }
  }

  // Retire la carte d'une reco traitée (fondu) et déplace le focus sur la reco
  // suivante — sur /doutes, un doute validé/écarté disparaît de la file sans
  // rechargement de page (refonte 2026-07-21).
  function removeCard(reco_id) {
    const current = document.querySelector('input[name="id"][value="' + CSS.escape(reco_id) + '"]:not([data-rattachement])');
    const li = current && current.closest('li.row');
    if (!li) return;
    const rows = Array.from(document.querySelectorAll('li.row[data-reco-id]'));
    const idx = rows.indexOf(li);
    const next = rows[idx + 1] || rows[idx - 1] || null;
    li.style.transition = 'opacity .18s ease, transform .18s ease';
    li.style.opacity = '0';
    li.style.transform = 'translateX(1.5rem)';
    setTimeout(() => {
      li.remove();
      if (next && window.__reco.setActiveRow) {
        window.__reco.setActiveRow(next, { noAutoplay: true });
      }
    }, 180);
  }

  // Retire le paramètre ?edit= de l'URL sans recharger (history.replaceState).
  // #4 : après une édition AJAX réussie, l'URL gardait `&edit=ubm-xxxx`, si
  // bien qu'un refresh rouvrait le formulaire et que la carte fraîchement
  // remplacée n'était plus « active » (les raccourcis V/C/D ne l'atteignaient
  // plus). On nettoie donc le param dès la sauvegarde.
  function clearEditParamFromUrl() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('edit')) return;
    url.searchParams.delete('edit');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  }

  async function ajaxPost(action, formData, reco_id) {
    try {
      const r = await fetch(action, {
        method: 'POST',
        headers: { 'Accept': 'application/json' },
        body: new URLSearchParams(formData),
      });
      const data = await r.json();
      // Sur /doutes : une action /save (validate/citation/discard/leur œuvre)
      // traite le doute → la carte DISPARAÎT de la file (au lieu d'être
      // remplacée par sa version « done »), et le focus passe à la suivante.
      const onDoutes = window.location.pathname === '/doutes';
      // Sur /doutes, /save ET /edit sont des décisions TERMINALES : le doute
      // traité (validé/écarté) ou corrigé DISPARAÎT de la file — le backend a
      // posé reviewedByHuman — au lieu d'être remplacé par sa carte « done ».
      // Le focus passe à la reco suivante (removeCard).
      const terminalDoutes = (action === '/save' || action === '/edit')
        && onDoutes && data.kind !== 'error';
      if (terminalDoutes) {
        removeCard(reco_id);
      } else if (data.card_html && !(action === '/rattachement' && data.kind === 'error')) {  // la saisie reste
        replaceCard(reco_id, data.card_html);
      }
      suivreRattachements(data, action === '/rattachement' && data.kind !== 'error' ? String(reco_id) : null);
      // Page épisode : le mode focus est passé à la suivante dès l'envoi
      // (reco:deciding) ; il confirme ici, ou revient sur la carte en erreur.
      if (action === '/save' && !onDoutes) {
        const ev = data.kind === 'error' ? 'reco:failed' : 'reco:decided';
        document.dispatchEvent(new CustomEvent(ev, { detail: { id: reco_id } }));
      }
      // Décision terminale sur /doutes → toast AVEC bouton « ↩ Annuler » (le
      // backend a empilé un instantané) au lieu du toast simple.
      // Idem sur la page épisode : le mode focus passe seul à la suivante, une
      // touche malheureuse doit pouvoir s'annuler sans revenir en arrière.
      const decidedOnEp = action === '/save' && !onDoutes && data.kind !== 'error';
      if (terminalDoutes || decidedOnEp) {
        undoToast(data.message || 'Traité — reco suivante.');
      } else if (data.message) {
        toast(data.message, data.kind || 'info');
      }
      // #4 — édition réussie : nettoie ?edit= et re-marque la carte active
      // pour que la validation clavier (V/C/D) agisse tout de suite dessus.
      // On NE nettoie PAS sur erreur de validation (le formulaire reste
      // ouvert pour correction).
      if (action === '/edit' && data.kind !== 'error') {
        clearEditParamFromUrl();
        // Sur /doutes la carte vient d'être retirée (édition terminale) → pas de
        // ré-activation. Ailleurs (/ep), on re-marque la carte fraîche active.
        if (!onDoutes) {
          const fresh = document.querySelector(
            'li.row[data-reco-id="' + CSS.escape(reco_id) + '"]'
          );
          if (fresh && window.__reco.setActiveRow) {
            window.__reco.setActiveRow(fresh, { noScroll: true, noAutoplay: true });
          }
        }
      }
    } catch (err) {
      toast('Erreur réseau : ' + err.message, 'error');
      if (action === '/save' && window.location.pathname !== '/doutes') {
        document.dispatchEvent(new CustomEvent('reco:failed', { detail: { id: reco_id } }));
      }
    }
  }

  // --- FLASH URL → TOAST ---
  // Au chargement : convertit un flash PRG (?flash=&kind=) en toast et
  // retire les paramètres de l'URL pour éviter la persistance au refresh.
  // Couvre aussi /rename-guest (non-AJAX) — pas besoin de bandeau.
  function consumeFlashFromUrl() {
    const qs = new URLSearchParams(window.location.search);
    const msg = qs.get('flash');
    if (!msg) return;
    const VALID_KINDS = new Set(['info', 'success', 'warning', 'error']);
    const rawKind = qs.get('kind');
    const kind = VALID_KINDS.has(rawKind) ? rawKind : 'info';
    toast(msg, kind);
    qs.delete('flash');
    qs.delete('kind');
    const clean = window.location.pathname
      + (qs.toString() ? '?' + qs.toString() : '')
      + window.location.hash;
    window.history.replaceState({}, '', clean);
    // Retire le bandeau serveur (devenu redondant).
    document.querySelectorAll('.flash').forEach((n) => n.remove());
  }
  initOnReady(consumeFlashFromUrl);

  // --- MANUAL MERGE ---
  // Fusion manuelle : sélection à la checkbox + barre flottante.
  function setupManualMerge() {
    const bar = document.querySelector('[data-merge-bar]');
    if (!bar) return;
    const counter = bar.querySelector('[data-merge-count]');
    const idsInput = bar.querySelector('[data-merge-ids]');
    const clearBtn = bar.querySelector('[data-merge-clear]');
    const submitBtn = bar.querySelector('button[type="submit"]');
    function update() {
      const checked = Array.from(
        document.querySelectorAll('[data-merge-select]:checked')
      );
      const ids = checked.map((c) => c.value);
      if (ids.length >= 1) {
        bar.hidden = false;
        counter.textContent = ids.length + ' reco' + (ids.length > 1 ? 's' : '')
          + ' sélectionnée' + (ids.length > 1 ? 's' : '');
        idsInput.value = ids.join(',');
        if (submitBtn) {
          submitBtn.disabled = ids.length < 2;
          submitBtn.title = ids.length < 2
            ? 'Sélectionne au moins 2 recos pour fusionner'
            : '';
        }
      } else {
        bar.hidden = true;
        idsInput.value = '';
      }
    }
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.hasAttribute('data-merge-select')) {
        update();
      }
    });
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        document.querySelectorAll('[data-merge-select]:checked')
          .forEach((c) => { c.checked = false; });
        update();
      });
    }
    update();
  }
  initOnReady(setupManualMerge);

  // --- PLAYER DRAG ---
  // Le handle en haut-gauche permet de glisser l'encart où on veut.
  // On utilise des coords `top/left` absolus (en remplaçant le `right` initial).
  // Pointer events : unifie souris + tactile + stylus (cf. #23).
  // setPointerCapture garde les events sur le handle même quand le doigt /
  // la souris sort de sa hitbox — UX plus fluide.
  // `touch-action: none` sur [data-player-drag] (cf. review_server.css)
  // empêche le scroll natif pendant le drag tactile.
  function setupPlayerDrag() {
    const wrap = document.querySelector('[data-player-wrap]');
    if (!wrap) return;
    const handle = wrap.querySelector('[data-player-drag]');
    if (!handle) return;
    let dragging = false, startX = 0, startY = 0, startLeft = 0, startTop = 0;
    handle.addEventListener('pointerdown', (e) => {
      const rect = wrap.getBoundingClientRect();
      // On bascule en coords gauche/haut absolues une fois saisi.
      wrap.style.left = rect.left + 'px';
      wrap.style.top = rect.top + 'px';
      wrap.style.right = 'auto';
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      try { handle.setPointerCapture(e.pointerId); } catch (_) { /* no-op */ }
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const nl = Math.max(0, Math.min(window.innerWidth - 40, startLeft + e.clientX - startX));
      const nt = Math.max(0, Math.min(window.innerHeight - 40, startTop + e.clientY - startY));
      wrap.style.left = nl + 'px';
      wrap.style.top = nt + 'px';
    });
    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      try { handle.releasePointerCapture(e.pointerId); } catch (_) { /* no-op */ }
    }
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }
  initOnReady(setupPlayerDrag);

  // --- PLAYER TOGGLE (vidéo YouTube flottante + audio Acast en barre du bas) ---
  // Deux lecteurs distincts, mutuellement exclusifs :
  //  - VIDÉO : encart flottant top-right (a[target="ytplayer"] charge l'iframe).
  //  - AUDIO : barre fixe en bas de page (a.tc-audio, épisode sans vidéo YT),
  //    avec boutons −10 s / +10 s pour naviguer finement (retour utilisateur
  //    2026-07-24). Chaque lien audio porte sa source (data-audio-src) → OK même
  //    sur une page multi-épisodes.
  function setupPlayerToggle() {
    const wrap = document.querySelector('[data-player-wrap]');
    const iframe = wrap && wrap.querySelector('iframe.player');
    const bar = document.querySelector('[data-audio-bar]');
    const audio = bar && bar.querySelector('[data-audio-player]');
    if (!wrap && !bar) return;
    function seekAudio(src, secs) {
      if (!audio || !bar) return;
      if (iframe) iframe.src = 'about:blank';   // coupe l'éventuelle vidéo
      if (wrap) wrap.classList.add('hidden');
      bar.classList.remove('hidden');
      if (audio.getAttribute('src') !== src) {
        audio.setAttribute('src', src);
        audio.load();
      }
      const go = () => {
        try { audio.currentTime = secs; } catch (_) { /* pas encore seekable */ }
        audio.play().catch(() => { /* autoplay bloqué : contrôles dispo */ });
      };
      if (audio.readyState >= 1) go();
      else audio.addEventListener('loadedmetadata', go, { once: true });
    }
    document.addEventListener('click', (e) => {
      const vClose = e.target.closest('[data-player-close]');
      if (vClose) {
        if (iframe) iframe.src = 'about:blank';
        if (wrap) wrap.classList.add('hidden');
        return;
      }
      const aClose = e.target.closest('[data-audio-close]');
      if (aClose) {
        if (audio) audio.pause();
        if (bar) bar.classList.add('hidden');
        return;
      }
      const skip = e.target.closest('[data-audio-skip]');
      if (skip && audio) {
        const delta = parseInt(skip.getAttribute('data-audio-skip'), 10) || 0;
        let t = (audio.currentTime || 0) + delta;
        if (t < 0) t = 0;
        if (!isNaN(audio.duration) && t > audio.duration) t = audio.duration;
        audio.currentTime = t;
        audio.play().catch(() => { /* autoplay bloqué */ });
        return;
      }
      const au = e.target.closest('a.tc-audio');
      if (au) {
        e.preventDefault();
        seekAudio(au.getAttribute('data-audio-src'),
                  parseInt(au.getAttribute('data-audio-secs'), 10) || 0);
        return;
      }
      const tc = e.target.closest('a[target="ytplayer"]');
      if (tc) {  // ouvrir la vidéo ferme l'audio (mutuellement exclusifs)
        if (audio) audio.pause();
        if (bar) bar.classList.add('hidden');
        if (wrap) wrap.classList.remove('hidden');
        // Focus l'iframe → les flèches ←/→ pilotent directement le lecteur
        // YouTube (seek ±5 s) sans avoir à cliquer dedans (retour user 07-25).
        // setTimeout : l'encart vient de passer de display:none à visible ;
        // on laisse un tick au navigateur avant de focus (sinon no-op).
        if (iframe) {
          setTimeout(() => {
            try { iframe.focus({ preventScroll: true }); } catch (_) { /* no-op */ }
          }, 80);
        }
      }
    });
  }
  initOnReady(setupPlayerToggle);

  // --- AJAX FORM SUBMIT (delegated) ---
  // Intercepte les submits sur les formulaires AJAX-able.
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const action = form.getAttribute('action') || '';
    // /save inclus (refonte 2026-07-21) : Valider/Citation/Leur œuvre/Pas une
    // reco se faisaient en POST natif → rechargement + retour en haut de page.
    // /retirer-lien : le ✕ d'un lien de la carte, remplacée sans recharger ;
    // /rattachement de même (2b).
    if (!['/edit', '/reenrich', '/save', '/retirer-lien', '/rattachement'].includes(action)) return;
    if (action === '/rattachement' && form.closest('.cluster-rattachement')) return;  // un membre de grappe n'a pas de carte
    e.preventDefault();
    const fd = new FormData(form);
    // FormData n'inclut PAS le bouton submit cliqué (name="action"
    // value=validate/citation/discard/guest-work) — on l'ajoute via e.submitter,
    // sinon le backend ne saurait pas quelle action appliquer.
    if (e.submitter && e.submitter.name) fd.set(e.submitter.name, e.submitter.value);
    const reco_id = fd.get('id');
    if (!reco_id) return;
    // Le serveur met plus d'une seconde à répondre : le mode focus n'attend
    // pas, il passe tout de suite à la suivante (sinon une 2ᵉ touche pressée
    // entre-temps décidait encore la même carte).
    if (action === '/save' && window.location.pathname !== '/doutes') {
      document.dispatchEvent(new CustomEvent('reco:deciding', {
        detail: { id: String(reco_id), action: String(fd.get('action') || '') },
      }));
    }
    ajaxPost(action, fd, reco_id);
  });

  // --- ÉDITION INLINE AJAX SUR /doutes (préserve le lecteur en pause) ---
  // « Corriger » (a.btn-edit) et « Annuler » (.edit-form a.back) étaient des
  // liens → rechargement de page → le lecteur vidéo mis en pause exprès (pour
  // lire l'orthographe à l'écran) se réinitialisait. On swappe le bloc en place
  // via /doubt-frag, sans toucher au reste de la page (retour utilisateur
  // 2026-07-23). Fallback sans JS : le lien navigue normalement.
  async function loadDoubtFrag(reco_id, edit) {
    try {
      const r = await fetch('/doubt-frag?id=' + encodeURIComponent(reco_id)
        + '&edit=' + (edit ? '1' : '0'), { headers: { 'Accept': 'text/html' } });
      if (!r.ok) return;
      const html = await r.text();
      if (!html.trim()) { removeCard(reco_id); return; }  // plus un doute
      replaceCard(reco_id, html);
      if (edit) {  // autofocus ne se déclenche pas sur un insert AJAX
        const idInput = document.querySelector(
          'input[name="id"][value="' + CSS.escape(reco_id) + '"]:not([data-rattachement])');
        const form = idInput && idInput.closest('form');
        const title = form && form.querySelector('input[name="title"]');
        if (title) { title.focus(); title.select(); }
      }
    } catch (err) {
      toast('Erreur réseau : ' + err.message, 'error');
    }
  }
  document.addEventListener('click', (e) => {
    if (window.location.pathname !== '/doutes') return;
    const editLink = e.target.closest('a.btn-edit');
    if (editLink) {
      const idInput = editLink.closest('li.row')
        && editLink.closest('li.row').querySelector('input[name="id"]');
      if (idInput) { e.preventDefault(); loadDoubtFrag(idInput.value, true); }
      return;
    }
    const cancel = e.target.closest('.edit-form a.back');
    if (cancel) {
      const idInput = cancel.closest('li.row')
        && cancel.closest('li.row').querySelector('input[name="id"]');
      if (idInput) { e.preventDefault(); loadDoubtFrag(idInput.value, false); }
    }
  });

  // --- NAMESPACE PARTAGÉ (M4 découpe en 3 fichiers) ---
  // Les helpers consommés par review_client_keyboard.js / _toolbar.js sont
  // publiés ici ; l'ordre de concaténation (core → keyboard → toolbar) est
  // garanti par review_render_common._CLIENT_JS.
  window.__reco = window.__reco || {};
  Object.assign(window.__reco, { initOnReady: initOnReady, toast: toast });
  // Hooks de test (jamais définis en prod — cf. tests/js/).
  if (window.__recoTestHooks) {
    Object.assign(window.__recoTestHooks, {
      clearEditParamFromUrl: clearEditParamFromUrl,
    });
  }
})();
