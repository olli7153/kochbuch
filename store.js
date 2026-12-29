// Gemeinsamer Speicher: Freigabe der Handys und Live-Abgleich über Firebase, auch offline nutzbar.
import * as F from './vendor/firebase.js';
import {firebaseConfig, HAUPTKONTO} from './config.js';

const $ = (s) => document.querySelector(s);
const FEHLER = {
  'auth/invalid-credential': 'Das Passwort stimmt nicht.',
  'auth/wrong-password': 'Das Passwort stimmt nicht.',
  'auth/user-not-found': 'Das Hauptkonto ist in Firebase noch nicht angelegt.',
  'auth/too-many-requests': 'Zu viele Versuche. Bitte ein paar Minuten warten.',
  'auth/network-request-failed': 'Keine Internetverbindung.',
};
const fehler = (x) => FEHLER[x?.code] || `Das hat nicht geklappt (${x?.code || x?.message || 'unbekannt'}).`;

// Zeigt genau einen Bereich des Startbildschirms: ask, wait, pass oder keinen
function screen(name, text = '') {
  $('#login').classList.add('show');
  for (const n of ['ask', 'wait', 'pass']) $('#l-' + n).hidden = n !== name;
  $('#lMsg').textContent = text;
}

if (!firebaseConfig) screen('', 'Der gemeinsame Speicher ist noch nicht eingerichtet.');
else start();

function start() {
  const app = F.initializeApp(firebaseConfig);
  const auth = F.getAuth(app);
  const fs = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({tabManager: F.persistentMultipleTabManager(), cacheSizeBytes: F.CACHE_SIZE_UNLIMITED}),
  });
  // Nur zum Testen auf dem eigenen Rechner
  if (firebaseConfig.emulator) {
    F.connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings: true});
    F.connectFirestoreEmulator(fs, '127.0.0.1', 8085);
  }
  const device = (uid) => F.doc(fs, 'devices', uid);

  // Offline bestätigt Firebase erst nach dem Abgleich. Die Änderung ist dann schon auf dem Gerät
  // gespeichert, deshalb nicht darauf warten; ein späterer Fehler wird trotzdem gemeldet.
  const write = (p) => new Promise((ok, no) => {
    let done = false;
    const t = setTimeout(() => { done = true; ok(); }, navigator.onLine ? 5000 : 0);
    p.then(() => { clearTimeout(t); ok(); }, (e) => { clearTimeout(t); if (done) window.kbError(e); else no(e); });
  });
  const collection = (name) => ({
    onSnapshot: (next, err) => F.onSnapshot(F.collection(fs, name), {includeMetadataChanges: true}, next, err),
    add: (d) => write(F.setDoc(F.doc(F.collection(fs, name)), d)),
    doc: (id) => {
      const r = F.doc(fs, name, id);
      return {set: (d) => write(F.setDoc(r, d)), update: (d) => write(F.updateDoc(r, d)), delete: () => write(F.deleteDoc(r))};
    },
  });
  function open() {
    $('#login').classList.remove('show');
    navigator.storage?.persist?.().catch(() => {});
    window.kbResolve({collection});
  }
  // Abmelden oder Zugriff verloren: Rezepte auch von diesem Gerät löschen
  async function wipe() {
    try { await F.signOut(auth); } catch {}
    try { await F.terminate(fs); await F.clearIndexedDbPersistence(fs); } catch {}
    location.reload();
  }

  let leaving = false, stop = null;
  F.onAuthStateChanged(auth, (u) => {
    if (leaving) return;
    stop?.(); stop = null;
    if (!u) return screen('ask');
    if (u.email === HAUPTKONTO) { open(); manage(); return; }
    let had = false;
    stop = F.onSnapshot(device(u.uid), {includeMetadataChanges: true}, (s) => {
      const d = s.data();
      if (d?.ok) { if (!had) { had = true; open(); } return; }
      if (s.metadata.fromCache && !d) { if (!had) screen('', 'Verbinde …'); return; }
      if (had || (!d && localStorage.getItem('kbAsked') === u.uid)) {
        leaving = true; localStorage.removeItem('kbAsked');
        sessionStorage.setItem('kbGone', '1'); wipe(); return;
      }
      if (!d) return; // Anfrage wird gerade angelegt
      localStorage.setItem('kbAsked', u.uid);
      $('#lCode').textContent = d.code; screen('wait');
    }, () => screen('', 'Der gemeinsame Speicher hat den Zugriff abgelehnt.'));
  });

  if (sessionStorage.getItem('kbGone')) {
    sessionStorage.removeItem('kbGone');
    setTimeout(() => { $('#lMsg').textContent = 'Dieses Handy hat keinen Zugriff mehr. Du kannst ihn neu anfragen.'; }, 600);
  }

  // Neues Handy: eigenes Gerätekonto anlegen und um Freigabe bitten
  $('#l-ask').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#lAsk'), rnd = () => crypto.randomUUID();
    b.disabled = true; $('#lMsg').textContent = 'Anfrage wird gesendet …';
    try {
      const u = auth.currentUser || (await F.createUserWithEmailAndPassword(auth, `geraet-${rnd()}@example.com`, rnd())).user;
      const code = String(1000 + crypto.getRandomValues(new Uint32Array(1))[0] % 9000);
      await F.setDoc(device(u.uid), {name: $('#lName').value.trim().slice(0, 40), code, ok: false, at: Date.now()});
    } catch (x) { screen('ask', fehler(x)); }
    b.disabled = false;
  };
  $('#l-pass').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('#lGo'); b.disabled = true; $('#lMsg').textContent = 'Anmelden …';
    try { await F.signInWithEmailAndPassword(auth, HAUPTKONTO, $('#lPw').value); $('#lPw').value = ''; }
    catch (x) { $('#lMsg').textContent = fehler(x); }
    b.disabled = false;
  };
  $('#lMain').onclick = () => { screen('pass'); $('#lPw').focus(); };
  $('#lBack').onclick = () => screen('ask');

  let sure = false;
  $('#bOut').onclick = function () {
    if (!sure) { sure = true; this.textContent = 'Wirklich? Danach ist eine neue Freigabe nötig'; return; }
    leaving = true; localStorage.removeItem('kbAsked');
    wipe();
  };

  // Haupthandy: Handys freigeben und entfernen
  function manage() {
    $('#bOut').textContent = 'Dieses Handy abmelden';
    $('#devs').hidden = false;
    let known = null;
    F.onSnapshot(F.collection(fs, 'devices'), (s) => {
      const list = s.docs.map((d) => ({id: d.id, ...d.data()})).sort((a, b) => a.ok - b.ok || a.at - b.at);
      const open = list.filter((d) => !d.ok);
      $('#bset').textContent = open.length ? `⚙ ${open.length}` : '⚙';
      const fresh = known && open.find((d) => !known.has(d.id));
      if (fresh || (!known && open.length)) window.kbToast(`${(fresh || open[0]).name} möchte Zugriff. Unter ⚙ freigeben.`);
      known = new Set(list.map((d) => d.id));
      $('#devList').replaceChildren(...list.map((d) => {
        const row = document.createElement('div'), t = document.createElement('span');
        row.className = 'cr'; t.style.flex = '1';
        t.textContent = d.ok ? d.name : `${d.name} · Code ${d.code}`;
        const btn = (text, cls, fn) => { const b = document.createElement('button'); b.className = cls; b.textContent = text; b.onclick = () => fn(b); return b; };
        const save = (p) => write(p).catch(window.kbError);
        row.append(t);
        if (!d.ok) row.append(btn('Freigeben', 'btn', () => save(F.updateDoc(device(d.id), {ok: true}))));
        row.append(btn(d.ok ? 'Entfernen' : 'Ablehnen', 'btn g', (b) => {
          if (d.ok && !b.dataset.s) { b.dataset.s = 1; b.textContent = 'Sicher?'; return; }
          save(F.deleteDoc(device(d.id)));
        }));
        return row;
      }));
      if (!list.length) $('#devList').textContent = 'Noch kein weiteres Handy.';
    }, window.kbError);
  }
}
