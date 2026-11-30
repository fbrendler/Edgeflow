#!/usr/bin/env node
/**
 * Captura a interface web de uma ONT/roteador (ex.: Sagemcom F@ST 5676 Claro)
 * para montar um simulador idêntico.
 *
 * Gera em OUT/:
 *   har/session.har          todas as requisições/respostas (com corpo)
 *   mirror/<host>/<path>     cópia de cada recurso (html, js, css, json, imagens, fontes)
 *   pages/NNN-<nome>.png     screenshot (página inteira) de cada tela visitada
 *   pages/NNN-<nome>.html    DOM renderizado de cada frame naquela tela
 *   pages/NNN-<nome>.forms.json  inventário de campos (input/select/textarea/botões)
 *   api-log.jsonl            chamadas XHR/fetch (método, url, corpo enviado, resposta)
 *   index.json               lista de telas, na ordem visitada
 *
 * Só LEITURA: não clica em botões de submit/salvar/aplicar e evita itens como
 * reiniciar, restaurar, atualizar firmware e sair (veja DENY).
 *
 * Uso:
 *   ONT_USER='...' ONT_PASS='...' node capture.js
 * Opcionais: ONT_URL (padrão http://192.168.0.1)  OUT (padrão ./ont-capture)
 *            HEADED=1 (mostra o navegador)  MAX_STEPS (padrão 250)
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = (process.env.ONT_URL || 'http://192.168.0.1').replace(/\/$/, '');
const USER = process.env.ONT_USER || '';
const PASS = process.env.ONT_PASS || '';
const OUT = path.resolve(process.env.OUT || 'ont-capture');
const MAX_STEPS = parseInt(process.env.MAX_STEPS || '250', 10);
const HEADED = !!process.env.HEADED;

// Itens que NUNCA devem ser clicados (alteram/derrubam o equipamento).
const DENY = /reinici|reboot|restart|reset|restaur|factory|f[aá]brica|sair|logout|log ?out|sign ?out|desligar|apagar|excluir|remover|delete|firmware|atualiz|upgrade|backup|salvar|aplicar|apply|save|submit|confirm/i;

const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
const slug = (s) => (s || 'pagina').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'pagina';

function mirrorPath(url) {
  const u = new URL(url);
  let p = decodeURIComponent(u.pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (u.search) p += '__' + slug(u.search);
  const safe = p.split('/').map((s) => s.replace(/[<>:"|?*\\]/g, '_')).join('/');
  return path.join(OUT, 'mirror', u.host.replace(':', '_'), safe);
}

(async () => {
  if (!USER || !PASS) {
    console.error("Defina ONT_USER e ONT_PASS (ex.: ONT_USER='CLARO_XXXXXX' ONT_PASS='...' node capture.js)");
    process.exit(1);
  }
  ['har', 'mirror', 'pages'].forEach((d) => mkdir(path.join(OUT, d)));

  const browser = await chromium.launch({ headless: !HEADED });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true, // ONTs usam certificado autoassinado
    recordHar: { path: path.join(OUT, 'har', 'session.har'), content: 'embed' },
    locale: 'pt-BR',
  });
  const page = await context.newPage();
  page.on('dialog', (d) => d.dismiss().catch(() => {}));

  const apiLog = fs.createWriteStream(path.join(OUT, 'api-log.jsonl'));
  page.on('response', async (res) => {
    try {
      const req = res.request();
      const url = res.url();
      if (!url.startsWith(BASE)) return;
      const body = await res.body().catch(() => null);
      if (body && res.status() < 400) {
        const f = mirrorPath(url);
        mkdir(path.dirname(f));
        fs.writeFileSync(f, body);
      }
      const rt = req.resourceType();
      if (rt === 'xhr' || rt === 'fetch') {
        let text = null;
        try { text = body ? body.toString('utf8') : null; } catch {}
        const posted = (req.postData() || '').split(PASS).join('***');
        apiLog.write(JSON.stringify({
          method: req.method(), url, status: res.status(),
          requestBody: posted || null, responseBody: text,
        }) + '\n');
      }
    } catch { /* ignora */ }
  });

  const settle = async () => {
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(700);
  };

  // ---------- login ----------
  console.log('Abrindo', BASE);
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await settle();
  const index = [];
  let counter = 0;

  async function snapshot(label) {
    const n = String(++counter).padStart(3, '0');
    const name = `${n}-${slug(label)}`;
    await page.screenshot({ path: path.join(OUT, 'pages', name + '.png'), fullPage: true }).catch(() => {});
    const frames = [];
    const forms = [];
    for (const fr of page.frames()) {
      try {
        frames.push({ url: fr.url(), html: await fr.content() });
        forms.push({
          frame: fr.url(),
          fields: await fr.$$eval('input,select,textarea,button', (els) => els.map((e) => ({
            tag: e.tagName.toLowerCase(), type: e.type || null, id: e.id || null, name: e.name || null,
            value: e.type === 'password' ? '***' : (e.value || null), text: (e.innerText || '').trim().slice(0, 80) || null,
            disabled: !!e.disabled,
            options: e.tagName === 'SELECT' ? [...e.options].map((o) => ({ v: o.value, t: o.text, sel: o.selected })) : undefined,
          }))),
        });
      } catch { /* frame destruído */ }
    }
    const html = frames.map((f) => `<!-- FRAME: ${f.url} -->\n${f.html.split(PASS).join('***')}`).join('\n\n');
    fs.writeFileSync(path.join(OUT, 'pages', name + '.html'), html);
    fs.writeFileSync(path.join(OUT, 'pages', name + '.forms.json'), JSON.stringify(forms, null, 2));
    index.push({ n, label, url: page.url(), frames: frames.map((f) => f.url) });
    console.log(`  [${n}] ${label}  (${page.url()})`);
  }

  await snapshot('login');

  const pw = page.locator('input[type=password]:visible').first();
  if (await pw.count()) {
    const frame = pw.page();
    const userInput = frame.locator('input[type=text]:visible, input:not([type]):visible, input[type=email]:visible').first();
    if (await userInput.count()) await userInput.fill(USER);
    await pw.fill(PASS);
    const btn = frame.locator('button[type=submit], input[type=submit], button:has-text("Entrar"), button:has-text("Login"), input[value*="Entrar" i], #login, .login-btn').first();
    if (await btn.count()) await btn.click(); else await pw.press('Enter');
    await settle();
  } else {
    console.log('Sem formulário de login visível; seguindo (talvez já autenticado).');
  }
  await snapshot('pos-login');

  // ---------- varredura ----------
  const visited = new Set();
  const CAND = 'a, [role=menuitem], [role=tab], li[onclick], li > span, .menu li, nav li, .tab, [class*=menu] li, [class*=tab] li, [data-href], [data-url]';

  async function candidates() {
    const out = [];
    for (const fr of page.frames()) {
      let items = [];
      try {
        items = await fr.$$eval(CAND, (els) => els.map((e, i) => {
          const r = e.getBoundingClientRect();
          const vis = r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
          const t = (e.innerText || e.getAttribute('title') || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
          return { i, text: t, href: e.getAttribute('href') || e.getAttribute('data-href') || e.getAttribute('data-url') || '', vis };
        }));
      } catch { continue; }
      for (const it of items) {
        if (!it.vis || (!it.text && !it.href)) continue;
        if (/^(javascript:|#)?$/i.test(it.href) && !it.text) continue;
        if (/^(mailto:|tel:)/i.test(it.href)) continue;
        if (it.href && /^https?:/i.test(it.href) && !it.href.startsWith(BASE)) continue; // links externos
        if (DENY.test(it.text) || DENY.test(it.href)) continue;
        out.push({ frame: fr, ...it, key: `${it.text}|${it.href}` });
      }
    }
    return out;
  }

  let steps = 0;
  for (;;) {
    if (steps >= MAX_STEPS) { console.log('MAX_STEPS atingido.'); break; }
    const next = (await candidates()).find((c) => !visited.has(c.key));
    if (!next) break;
    visited.add(next.key);
    steps++;
    try {
      const el = (await next.frame.$$(CAND))[next.i];
      if (!el) continue;
      await el.scrollIntoViewIfNeeded().catch(() => {});
      await el.click({ timeout: 4000 });
      await settle();
      await snapshot(next.text || next.href || 'item');
    } catch (e) {
      console.log('  (ignorado)', next.key, '-', String(e.message).split('\n')[0]);
    }
  }

  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 2));
  apiLog.end();
  await context.close(); // grava o HAR
  await browser.close();

  // remove a senha de login do HAR
  const harFile = path.join(OUT, 'har', 'session.har');
  try { fs.writeFileSync(harFile, fs.readFileSync(harFile, 'utf8').split(PASS).join('***')); } catch {}

  console.log(`\nPronto: ${index.length} telas em ${OUT}`);
  console.log('Compacte a pasta e me envie (ou faça commit em tools/ont-capture/saida).');
})().catch((e) => { console.error(e); process.exit(1); });
