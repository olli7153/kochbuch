// Liest Rezepte aus Fotos. Die Texterkennung (Tesseract) läuft auf dem Handy, das Foto wird nirgendwohin geschickt.
const FotoRezept = (() => {
  const base = new URL('vendor/ocr/', document.baseURI).href;
  let worker = null, onProgress = () => {};

  const load = (src) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('offline')); };
    document.head.append(s);
  });
  async function getWorker() {
    if (!window.Tesseract) await load(base + 'tesseract.min.js');
    let failed;
    const broken = new Promise((_, no) => { failed = no; });
    const w = await Promise.race([broken, Tesseract.createWorker('deu', 1, {
      workerPath: base + 'worker.min.js', corePath: base.slice(0, -1), langPath: base.slice(0, -1), workerBlobURL: false,
      logger: (m) => { if (m.status === 'recognizing text') onProgress(m.progress); },
      errorHandler: (e) => failed(new Error(String(e))),
    })]);
    await w.setParameters({tessedit_pageseg_mode: '3'}); // Spalten selbst erkennen
    return w;
  }

  // Foto verkleinern, drehen und Schatten ausgleichen: jeder Punkt wird durch die Helligkeit seiner Umgebung geteilt
  function prepare(img, max, turn) {
    const w0 = img.naturalWidth, h0 = img.naturalHeight, k = Math.min(max / Math.max(w0, h0), 2);
    const w = Math.round(w0 * k), h = Math.round(h0 * k), c = document.createElement('canvas');
    c.width = turn % 2 ? h : w; c.height = turn % 2 ? w : h;
    const x = c.getContext('2d', {willReadFrequently: true});
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(turn * Math.PI / 2);
    x.drawImage(img, -w / 2, -h / 2, w, h);
    const W = c.width, H = c.height, d = x.getImageData(0, 0, W, H), p = d.data, g = new Uint8Array(W * H);
    for (let i = 0; i < g.length; i++) g[i] = (p[i * 4] * 77 + p[i * 4 + 1] * 150 + p[i * 4 + 2] * 29) >> 8;
    // Papierhelligkeit je Kästchen: heller Wert (90 %), danach weich dazwischen gerechnet
    const S = Math.max(16, Math.round(Math.max(W, H) / 50)), gw = Math.ceil(W / S), gh = Math.ceil(H / S), bg = new Float32Array(gw * gh);
    for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
      const hist = new Uint32Array(256); let n = 0;
      for (let y = by * S; y < Math.min(H, by * S + S); y += 2) for (let q = bx * S; q < Math.min(W, bx * S + S); q += 2) { hist[g[y * W + q]]++; n++; }
      let v = 255, s = 0; while (v > 0 && (s += hist[v]) < n * .1) v--;
      bg[by * gw + bx] = Math.max(v, 40);
    }
    const at = (a, b) => bg[Math.min(gh - 1, Math.max(0, b)) * gw + Math.min(gw - 1, Math.max(0, a))];
    for (let y = 0; y < H; y++) {
      const fy = y / S - .5, y0 = Math.floor(fy), ty = fy - y0;
      for (let q = 0; q < W; q++) {
        const fx = q / S - .5, x0 = Math.floor(fx), tx = fx - x0;
        const b = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
        const i = y * W + q; p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = Math.min(255, g[i] / b * 255);
      }
    }
    x.setTransform(1, 0, 0, 1, 0, 0); x.putImageData(d, 0, 0);
    return c;
  }

  // Ein Foto lesen: Liste von Absätzen, jeder Absatz eine Liste von Zeilen {t: Text, h: Schrifthöhe}
  async function readPhoto(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); }
    catch { URL.revokeObjectURL(url); throw new Error('Dieses Bild kann hier nicht gelesen werden. Bitte als JPG oder PNG wählen.'); }
    try {
      worker ||= await getWorker();
      const run = async (max, turn) => (await worker.recognize(prepare(img, max, turn), {rotateAuto: true}, {text: true, blocks: true})).data;
      let r = await run(2600, 0);
      // Quer oder kopfüber fotografiert? Dann die beste Drehung suchen
      if (words(r) < 12 || r.confidence < 60) {
        let best = 0, top = score(await run(1300, 0));
        for (const t of [1, 3, 2]) { const s = score(await run(1300, t)); if (s > top * 1.3) { top = s; best = t; } }
        if (best) r = await run(2600, best);
      }
      if (words(r) < 5 || r.confidence < 45) return null;
      const lines = (r.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).filter((l) => l.confidence > 35);
      const paras = layout(lines.map((l) => ({h: l.rowAttributes?.rowHeight || l.bbox.y1 - l.bbox.y0,
        words: l.words.map((w) => ({t: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y: (w.bbox.y0 + w.bbox.y1) / 2}))})));
      return paras;
    } finally { URL.revokeObjectURL(url); }
  }
  // Spalten und Absätze aus der Lage der Wörter bestimmen. Tesseract liest nebeneinander stehende Spalten oft als eine Zeile.
  function layout(rows) {
    let segs = [];
    for (const {h, words} of rows) {
      let cur = null;
      for (const w of words) {
        if (cur && w.x0 - cur.x1 < h * 1.3) { cur.t += ' ' + w.t; cur.x1 = Math.max(cur.x1, w.x1); cur.ys.push(w.y); }
        else segs.push(cur = {t: w.t, h, x0: w.x0, x1: w.x1, ys: [w.y]});
      }
    }
    segs = segs.map((s) => ({...s, y: s.ys.sort((a, b) => a - b)[s.ys.length >> 1]})).filter((s) => /[\p{L}\d½¼¾⅓⅔%]/u.test(s.t)).sort((a, b) => a.y - b.y);
    const right = (s) => segs.filter((o) => o !== s && Math.abs(o.y - s.y) < Math.min(o.h, s.h) * .6 && o.x0 > s.x1).sort((a, b) => a.x0 - b.x0)[0];
    // Mengen, die in einer eigenen Spalte stehen, gehören zur Zutat rechts daneben
    for (const s of [...segs].sort((a, b) => b.x0 - a.x0)) {
      const o = rQty.test(tidy(s.t)) && right(s);
      if (o && o.x0 - s.x1 < s.h * 8) { s.t += ' ' + o.t; s.x1 = o.x1; segs.splice(segs.indexOf(o), 1); }
    }
    const order = (L) => {
      const gaps = L.map((s) => { const o = right(s); return o && L.includes(o) ? {a: s.x1, b: o.x0, y: s.y} : null; }).filter(Boolean);
      let best = null;
      for (const g of gaps) {
        const x = (g.a + g.b) / 2, hit = gaps.filter((q) => q.a < x && q.b > x);
        if (!best || hit.length > best.hit.length) best = {x, hit};
      }
      if (!best || best.hit.length < 2) return [L];
      // Bereich mit zwei Spalten nach oben und unten ausdehnen, bis eine Zeile über beide Spalten läuft
      const cross = (s) => s.x0 < best.x && s.x1 > best.x;
      let i = L.findIndex((s) => s.y >= best.hit[0].y - 1), j = L.findLastIndex((s) => s.y <= best.hit[best.hit.length - 1].y + s.h);
      while (i > 0 && !cross(L[i - 1])) i--;
      while (j < L.length - 1 && !cross(L[j + 1])) j++;
      const M = L.slice(i, j + 1);
      return [...(i ? order(L.slice(0, i)) : []), ...order(M.filter((s) => s.x1 <= best.x || cross(s))), ...order(M.filter((s) => s.x0 >= best.x)), ...(j < L.length - 1 ? order(L.slice(j + 1)) : [])];
    };
    const paras = [];
    for (const col of order(segs)) {
      const step = col.slice(1).map((s, i) => (s.y - col[i].y) / s.h).filter((d) => d > .7).sort((a, b) => a - b), usual = Math.min(step[step.length >> 2] || 1.4, 2);
      let P = null;
      col.forEach((s, i) => {
        const o = col[i - 1], t = tidy(s.t); if (!t) return;
        if (!P || !o || (s.y - o.y) / s.h > usual * 1.35 || Math.abs(s.h - o.h) > Math.max(s.h, o.h) * .3) paras.push(P = []);
        P.push({t, h: s.h});
      });
    }
    return paras;
  }
  const good = (r) => (r.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))).filter((w) => w.confidence > 70 && w.bbox.x1 - w.bbox.x0 > w.bbox.y1 - w.bbox.y0 && /\p{L}{3}/u.test(w.text));
  const words = (r) => good(r).length, score = (r) => good(r).reduce((s, w) => s + w.text.length, 0);
  const tidy = (t) => t.replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\d½¼¾⅓⅔(%]+/u, '')
    .replace(/^[lI|] (?=(EL|TL|Prise|Bund|Dose|kg|Liter)(?![\p{L}]))/u, '1 ')
    .replace(/^(\d+(?:[.,]\d+)?) [1I|] (?=\p{Lu})/u, '$1 l ')
    // Brüche wie ½ liest die Erkennung als %. Welcher Bruch es war, ist nicht sicher, also nachfragen statt raten.
    .replace(/^(\d* ?)%[^\p{L}\d]*(?=\p{L})/u, '$1? ').replace(/^(?:TL|TIL|EL)(?= |$)/, (u) => `? ${u[0]}L`)
    // Häufige Verwechslungen bei Einheiten direkt hinter einer Zahl
    .replace(/^(\d+) ?(?:EE|El|E1)(?![\p{L}\d])/u, '$1 EL').replace(/^(\d+) ?m(?:il|I|1)(?![\p{L}\d])/u, '$1 ml').replace(/^(\d+0)9g(?![\p{L}])/u, '$1 g').trim();

  const UNIT = '(?:g|gr|kg|mg|ml|cl|dl|l|Liter|EL|TL|Essl(?:öffel|\\.)|Teel(?:öffel|\\.)|Prisen?|Msp|Messerspitzen?|Bund|Dosen?|Becher|Tassen?|Pck|Pkg|Päckchen|Packung(?:en)?|Zehen?|Scheiben?|Stück|Stk|St|Stangen?|Zweige?|Würfel|Gläser|Glas|Handvoll|Blatt|Blätter|Spritzer|Kugeln?|cm)';
  const NUM = '(?:ca\\.? ?)?(?:\\d* ?\\?|\\d+ \\d/\\d|\\d+/\\d+|\\d+[.,]\\d+|\\d* ?[½¼¾⅓⅔]|\\d+)(?: ?(?:-|–|bis) ?\\d+)?';
  const rUnit = new RegExp(`^${NUM} ?${UNIT}(?![\\p{L}])`, 'u'), rNum = new RegExp(`^${NUM} \\p{L}`, 'u');
  const rQty = new RegExp(`^${NUM}(?: ?${UNIT}\\.?)?$`, 'u');
  const rIng = /^(?:die )?(?:zutaten|das brauchst du|das braucht ihr|einkaufsliste)(?![\p{L}])/iu;
  const rStep = /^(?:zubereitung|anleitung|zubereitungsschritte|arbeitsschritte|so geht.?s|so wird.?s gemacht|schritte)(?![\p{L}])(?!s?zeit)/iu;
  const rTime = /(?:arbeits|zubereitungs|gesamt|koch|back)?zeit(?:\s*(?:ca\.?|etwa))?[:\s]*(?:ca\.?\s*|etwa\s*)?(\d+(?:[.,]\d+)?\s*(?:min(?:uten)?|std|stunden?|h)(?![\p{L}])\.?(?:\s*\d+\s*min(?:uten)?\.?)?)/iu;
  const rServ = /(\d+)(?:\s*(?:-|–|bis)\s*\d+)?\s*(?:portion|person|stück(?![\p{L}])|pers\.)/iu;
  const rNo = /^(?:schritt )?\d{1,2} ?[.):] ?(?=\D)/i;
  const rDur = /(\d+ ?(?:min(?:uten)?|std|stunden?)(?![\p{L}])\.?(?: ?\d+ ?min(?:uten)?(?![\p{L}])\.?)?)/iu;
  // Sternebewertung von Rezeptseiten, z. B. „4,6 (213)“ oder „213 Bewertungen“
  const rStars = /[★☆⭐]|(?<!\d)[0-5][.,]\d ?\(\d+\)|\d ?(?:bewertungen|kommentare)(?![\p{L}])/iu;
  const isMeta = (t) => /^\W*\d*\W*$/.test(t) || (t.length < 60 && !rUnit.test(t) && !rIng.test(t) && !rStep.test(t) &&
    (rTime.test(t) || rStars.test(t) || /^(?:für |ergibt )?(?:ca\.? )?\d+(?: ?(?:-|–|bis) ?\d+)? (?:portionen|portion|personen|person|stück)(?![\p{L}])[^,]{0,12}$/iu.test(t) || /\d\s*(?:kcal|kj)(?![\p{L}])/iu.test(t)));

  // Zeilen eines Absatzes verbinden, Silbentrennung am Zeilenende auflösen
  const glue = (a, b) => /\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) && !/^(?:und|oder|bzw)(?![\p{L}])/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`;

  function sort(pages, findTitle) {
    const all = pages.flat(2), text = all.map((l) => l.t).join('\n');
    // Kopf der Seite bis zu den Zutaten: nur dort ist eine Zeile wie „25 Min. einfach“ eine Angabe und kein Arbeitsschritt
    const top = all.slice(0, Math.max(0, all.findIndex((l) => rIng.test(l.t) || rStep.test(l.t) || rUnit.test(l.t))));
    const isDur = (l) => top.includes(l) && l.t.length < 30 && /^\d+ ?(?:min|std|stunde)/i.test(l.t);
    let title = '';
    if (findTitle) {
      // Der Titel ist die größte Schrift auf der ersten Seite, auch über mehrere Zeilen
      const cand = pages[0].flat().filter((l) => (l.t.match(/\p{L}/gu) || []).length > 3 && l.t.length < 70 && !rIng.test(l.t) && !rStep.test(l.t) && !isMeta(l.t) && !rUnit.test(l.t));
      const typ = mid(pages[0].flat());
      const big = cand.filter((l) => l.h > typ * 1.2).reduce((a, l) => (l.h > (a?.h || 0) * 1.12 ? l : a), null)
        || cand.slice(0, 1).find((l) => l === pages[0][0]?.[0] && pages[0][0].length === 1 && !/[.,:]$/.test(l.t));
      if (big) {
        const L = pages[0].flat(); let i = L.indexOf(big); const from = i;
        while (i + 1 < L.length && i - from < 2 && cand.includes(L[i + 1]) && L[i + 1].h > big.h * .85 && L[i + 1].h < big.h * 1.15 && typ < big.h * .85) i++;
        const used = L.slice(from, i + 1);
        title = used.map((l) => l.t).reduce(glue); used.forEach((l) => { l.skip = true; });
      }
    }
    const ing = [], st = [], pre = []; let mode = '', head = [];
    for (const para of pages.flat()) {
      let part = [];
      const flush = () => {
        let L = part.map((l) => l.t); part = [];
        if (!L.length) return;
        // Zwischenüberschrift wie „Für den Teig:“ gehört zum nächsten Absatz
        if (L.length === 1 && L[0].length < 40 && /^für de[nr] |:$/iu.test(L[0])) { head.push(L[0]); return; }
        L = [...head.splice(0), ...L];
        const units = L.filter((t) => rUnit.test(t)).length, nums = L.filter((t) => rUnit.test(t) || (rNum.test(t) && t.length < 45)).length;
        const joined = L.join(' '), prose = joined.length > 90 && units < L.length / 3 && /\p{L}{3}[.!:](?: |$)/u.test(joined) && joined.length / L.length > 22;
        let kind = mode;
        if (mode === 'ing' && prose) kind = mode = 'st';
        else if (mode === 'st' && units && units >= L.length / 2 && !prose) kind = 'ing';
        else if (!mode) kind = nums && nums >= L.length / 2 && !rNo.test(L[0]) ? 'ing' : rNo.test(L[0]) || ((ing.length || st.length) && joined.length > 30) ? 'st' : '';
        if (kind === 'ing') {
          for (const t of L) {
            const last = ing[ing.length - 1];
            if (last && !rUnit.test(t) && (/(?:[,(-]|(?<!\p{L})(?:und|oder|mit|von|zum|zur|für|in|aus))$/u.test(last) || (/\([^)]*$/.test(last)))) ing[ing.length - 1] = glue(last, t);
            else ing.push(t);
          }
        } else if (kind === 'st') {
          L.forEach((t, n) => {
            const last = st[st.length - 1], num = rNo.test(t);
            if (last && !num && (n > 0 || !/[.!?:)]$/.test(last))) st[st.length - 1] = glue(last, t);
            else st.push(t);
          });
        } else if (ing.length && L.every((t) => t.length < 45)) ing.push(...L);
        else pre.push(L.reduce(glue));
      };
      for (const l of para) {
        if (l.skip || isMeta(l.t) || isDur(l)) continue;
        const m = rIng.test(l.t) && l.t.length < 60 ? 'ing' : rStep.test(l.t) && (l.t.length < 30 || /^\p{L}+:/u.test(l.t)) ? 'st' : '';
        if (!m) { part.push(l); continue; }
        flush(); mode = m;
        const rest = l.t.match(/^[^:]{3,40}:\s*(.{3,})$/); if (rest) part.push({t: rest[1]});
      }
      flush();
    }
    // Text vor den Zutaten ist die Beschreibung, ohne Zutaten oder Schritte ist er die Zubereitung
    const intro = findTitle && ing.length && st.length;
    if (!intro) st.unshift(...pre.filter((t) => t.length > 30));
    const time = text.match(rTime) || top.find((l) => l.t.length < 60 && rDur.test(l.t))?.t.match(rDur), serv = text.match(rServ);
    return {title: caps(title), desc: intro ? pre.filter((d) => d.length > 25).join(' ').slice(0, 300) : '', ing,
      st: st.map((s) => s.replace(rNo, '').trim()).filter((s) => s.length > 2), time: time ? time[1].trim() : '', serv: serv ? serv[1] : ''};
  }
  const mid = (L) => L.map((l) => l.h).sort((a, b) => a - b)[L.length >> 1] || 0;
  const caps = (t) => (t.length > 3 && t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/ (Und|Mit|Oder|In|Im|Auf|Aus|Von|Vom|Für|À|La)(?= )/g, (w) => w.toLowerCase()) : t);

  // Mehrere Fotos ergeben zusammen ein Rezept. status(Text) meldet den Fortschritt.
  async function read(files, {findTitle = true, status = () => {}} = {}) {
    const pages = []; let bad = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const no = files.length > 1 ? `Foto ${i + 1} von ${files.length}` : 'Foto';
        status(`${no} wird gelesen …`);
        onProgress = (p) => status(`${no} wird gelesen … ${Math.round(p * 100)} %`);
        const p = await readPhoto(files[i]); if (p) pages.push(p); else bad++;
      }
    } catch (x) {
      if (/^Dieses Bild/.test(x.message)) throw x;
      throw new Error('Die Texterkennung konnte nicht starten. Beim ersten Mal braucht sie Internet. Bitte noch einmal versuchen.');
    } finally { onProgress = () => {}; worker?.terminate(); worker = null; }
    return {...(pages.length ? sort(pages, findTitle) : {title: '', desc: '', ing: [], st: [], time: '', serv: ''}), bad};
  }
  return {read, sort};
})();
