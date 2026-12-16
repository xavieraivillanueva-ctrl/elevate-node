#!/usr/bin/env node
/**
 * Elevate Node — sync_google_notebook.mjs
 * CLI para listar cuadernos reales, crear un nuevo cuaderno y subir las fuentes
 * consolidadas en https://notebook.google.com usando las cookies vigentes de
 * notebooklm-mcp (state.json) y patchright.
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const NPM_GLOBAL_ROOT = path.join(
  process.env.APPDATA || 'C:\\Users\\zero_\\AppData\\Roaming',
  'npm',
  'node_modules',
  'notebooklm-mcp'
);

const HOME_URL = 'https://notebook.google.com/';
const SOURCES_DIR = 'H:\\Mi unidad\\Elevate Node\\Cuaderno_Google_Notebook';
const DEFAULT_TITLE = 'Elevate Node — Índice Maestro, Código, Arquitectura y Junta Directiva';

const SOURCE_FILES = [
  '00_INDICE_MAESTRO_ELEVATE_NODE.md',
  '01_ANALISIS_JUNTA_DIRECTIVA_C_LEVEL_ELEVATE_NODE.md',
  '02_CODIGO_BACKEND_SUPABASE_Y_EDGE_FUNCTIONS.md',
  '03_CODIGO_APP_B2C_Y_SHARED.md',
  '04_CODIGO_APP_B2B_Y_DEPLOY.md',
  '05_REPORTES_AUDITORIAS_Y_ESTRATEGIA_ELEVATE_NODE.md',
  '06_ARQUITECTURA_COMPLETA_Y_COMPOSICION_ELEVATE_NODE.md',
].map((name) => path.join(SOURCES_DIR, name));

function parseArgs(argv) {
  const nbIdx = argv.indexOf('--notebook');
  return {
    listOnly: argv.includes('--list'),
    createAndUpload: argv.includes('--create-and-upload'),
    headed: argv.includes('--headed'),
    inspect: argv.includes('--inspect'),
    notebookUrl: nbIdx !== -1 && argv[nbIdx + 1] ? argv[nbIdx + 1] : null,
  };
}

async function loadDeps() {
  const configUrl = pathToFileURL(path.join(NPM_GLOBAL_ROOT, 'dist', 'config.js')).href;
  const patchrightUrl = pathToFileURL(path.join(NPM_GLOBAL_ROOT, 'node_modules', 'patchright', 'index.mjs')).href;
  const [{ CONFIG }, { chromium }] = await Promise.all([
    import(configUrl),
    import(patchrightUrl),
  ]);
  return { CONFIG, chromium };
}

async function extractHomeInfo(page) {
  return await page.evaluate(() => {
    const cards = Array.from(
      document.querySelectorAll('project-button, .project-button, [class*="project-card"], mat-card, a[href*="/notebook/"], [role="listitem"], [role="row"]')
    );

    const seen = new Set();
    const notebooks = [];

    // Inspect project-button / cards on Google Notebook home
    for (const el of cards) {
      const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (/^(Crear nuevo|Create new|Nuevo cuaderno|New notebook|\+ Crear|\+ New)/i.test(text)) continue;

      const titleEl = el.querySelector('.project-button-title, [class*="title"], h2, h3, span');
      const title = (titleEl?.innerText || text).replace(/\s+/g, ' ').trim();
      const href = el.getAttribute?.('href') || el.querySelector?.('a[href*="/notebook/"]')?.getAttribute('href') || '';
      const key = href || title;
      if (!title || seen.has(key)) continue;
      // Filter navigation buttons or chrome UI
      if (title.length < 2 || /^(Inicio|Home|Todo|All|Mis cuadernos|My notebooks|Destacados|Featured|Configuración|Settings|Ayuda|Help)$/i.test(title)) continue;
      seen.add(key);
      notebooks.push({ title, rawText: text, href });
    }

    const buttons = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .map((b) => ({
        tag: b.tagName,
        text: (b.innerText || '').replace(/\s+/g, ' ').trim(),
        aria: b.getAttribute('aria-label') || '',
        cls: b.className || '',
      }))
      .filter((b) => b.text || b.aria)
      .slice(0, 40);

    return {
      url: window.location.href,
      title: document.title,
      notebooks,
      buttons,
    };
  });
}

async function findAndClickCreateButton(page) {
  const candidates = [
    page.locator('button[aria-label="Nuevo cuaderno"]').first(),
    page.locator('button:has-text("Nuevo cuaderno")').first(),
    page.locator('button.create-new-button').first(),
    page.locator('button:has-text("Crear nuevo")').first(),
    page.locator('button:has-text("Crear cuaderno")').first(),
    page.locator('button:has-text("Create new")').first(),
    page.locator('button:has-text("Create notebook")').first(),
    page.locator('[role="button"]:has-text("Nuevo cuaderno")').first(),
    page.locator('[role="button"]:has-text("Crear nuevo")').first(),
    page.locator('[role="button"]:has-text("Create new")').first(),
    page.locator('[aria-label*="Nuevo cuaderno" i], [aria-label*="Crear nuevo" i], [aria-label*="Create new" i], [aria-label*="new notebook" i]').first(),
  ];

  for (const loc of candidates) {
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click();
      return true;
    }
  }
  return false;
}

async function getSourceStats(page) {
  return await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('button.source-stretched-button'));
    const subtitle = document.querySelector('.cover-subtitle-source-count')?.innerText?.trim() || '';
    const titleInput = document.querySelector('input.title-input');
    const names = items
      .map((i) => i.getAttribute('aria-label') || (i.innerText || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return {
      itemCount: items.length,
      subtitle,
      currentTitle: titleInput?.value || document.title || '',
      names,
    };
  });
}

async function uploadSingleFile(page, filePath) {
  // Check if a VISIBLE Add-source dialog (NOT the hidden emoji-keyboard) is already open
  const hasVisibleUploadDialog = await page.evaluate(() => {
    const dlgs = Array.from(document.querySelectorAll('[role="dialog"], mat-dialog-container'));
    return dlgs.some((d) => {
      const cls = String(d.className || '');
      return !cls.includes('emoji-keyboard') && d.offsetParent !== null;
    });
  });

  let fileInput = page.locator('input[type="file"]').first();

  if (!hasVisibleUploadDialog && (await fileInput.count()) === 0) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);

    const addBtn = page.locator('button[aria-label="Agregar fuente"], button[aria-label="Agregar fuentes"], button:has-text("Agregar fuentes"), button:has-text("Add sources")').first();
    await addBtn.waitFor({ state: 'visible', timeout: 10000 });
    await addBtn.click();
    await page.waitForTimeout(1800);
    fileInput = page.locator('input[type="file"]').first();
  }

  const before = await getSourceStats(page);

  if ((await fileInput.count()) > 0) {
    await fileInput.setInputFiles(filePath);
  } else {
    const uploadBtns = [
      page.locator('button:has-text("Subir archivos"), button:has-text("Subir fuentes"), button:has-text("Subir un archivo"), button:has-text("Cargar archivos"), button:has-text("Subir")').first(),
      page.locator('[role="button"]:has-text("Subir"), [role="button"]:has-text("Upload")').first(),
      page.locator('button:has-text("Upload files"), button:has-text("Upload sources"), button:has-text("Upload")').first(),
      page.locator('[aria-label*="Subir" i], [aria-label*="Upload" i]').first(),
    ];
    let triggered = false;
    for (const ub of uploadBtns) {
      if ((await ub.count()) > 0 && (await ub.isVisible().catch(() => false))) {
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 15000 }).catch(() => null),
          ub.click(),
        ]);
        if (chooser) {
          await chooser.setFiles(filePath);
          triggered = true;
          break;
        }
        await page.waitForTimeout(800);
        const revealedInput = page.locator('input[type="file"]').first();
        if ((await revealedInput.count()) > 0) {
          await revealedInput.setInputFiles(filePath);
          triggered = true;
          break;
        }
      }
    }
    if (!triggered) {
      const dialogDump = await page.evaluate(() => {
        const dlgs = Array.from(document.querySelectorAll('[role="dialog"], mat-dialog-container'));
        const dlg = dlgs.find((d) => !String(d.className || '').includes('emoji-keyboard') && d.offsetParent !== null) || document.body;
        return Array.from(dlg.querySelectorAll('button, [role="button"], input, span')).map((el) => ({
          tag: el.tagName,
          type: el.getAttribute?.('type') || '',
          text: (el.innerText || '').replace(/\s+/g, ' ').trim(),
          aria: el.getAttribute?.('aria-label') || '',
        })).filter((x) => x.text || x.aria || x.type === 'file').slice(0, 40);
      });
      throw new Error('No se encontró input[type="file"] ni botón de subida. Dialog DOM: ' + JSON.stringify(dialogDump));
    }
  }

  // Wait up to 45s for source count or filenames to update
  const targetName = path.basename(filePath);
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1500);
    const after = await getSourceStats(page);
    if (after.itemCount > before.itemCount || after.names.includes(targetName)) {
      await page.waitForTimeout(1000);
      return after;
    }
  }
  return await getSourceStats(page);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { CONFIG, chromium } = await loadDeps();
  const statePath = path.join(CONFIG.browserStateDir, 'state.json');

  if (!fs.existsSync(statePath)) {
    throw new Error(`No existe state.json en ${statePath}`);
  }

  for (const f of SOURCE_FILES) {
    if (!fs.existsSync(f)) {
      throw new Error(`Falta archivo fuente: ${f}`);
    }
  }

  const browser = await chromium.launch({
    channel: 'chrome',
    headless: !opts.headed,
    args: ['--disable-blink-features=AutomationControlled'],
  });

  try {
    const ctx = await browser.newContext({
      storageState: statePath,
      locale: 'es-MX',
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();
    await page.goto(HOME_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);

    const landedUrl = page.url();
    if (landedUrl.includes('accounts.google.com')) {
      console.log(JSON.stringify({ status: 'LOGIN_REQUIRED', url: landedUrl }, null, 2));
      process.exitCode = 1;
      return;
    }

    const homeInfo = await extractHomeInfo(page);

    if (opts.listOnly && !opts.createAndUpload) {
      console.log(JSON.stringify({ status: 'OK_LIST', ...homeInfo }, null, 2));
      return;
    }

    if (opts.notebookUrl && opts.inspect) {
      await page.goto(opts.notebookUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4500);
      const beforeDom = await page.evaluate(() => ({
        dialogs: Array.from(document.querySelectorAll('[role="dialog"], mat-dialog-container')).map((d) => ({
          cls: d.className,
          vis: d.offsetParent !== null,
          txt: (d.innerText || '').slice(0, 120),
        })),
        btns: Array.from(document.querySelectorAll('button')).map((b) => ({
          txt: (b.innerText || '').replace(/\s+/g, ' ').trim(),
          aria: b.getAttribute('aria-label') || '',
          cls: b.className,
        })).filter((x) => x.txt || x.aria).slice(0, 35),
        inputs: Array.from(document.querySelectorAll('input')).map((i) => ({
          type: i.type,
          cls: i.className,
          aria: i.getAttribute('aria-label') || '',
        })),
      }));
      console.log(JSON.stringify(beforeDom, null, 2));
      return;
    }

    if (opts.notebookUrl) {
      await page.goto(opts.notebookUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(4000);
      const initialStats = await getSourceStats(page);
      const existingNamesText = initialStats.names.join(' || ');

      const uploaded = [];
      for (const filePath of SOURCE_FILES) {
        const base = path.basename(filePath);
        if (existingNamesText.includes(base)) {
          console.error(`[SKIP] Ya existe en el cuaderno: ${base}`);
          continue;
        }
        const stats = await uploadSingleFile(page, filePath);
        uploaded.push({
          file: base,
          itemCount: stats.itemCount,
          subtitle: stats.subtitle,
        });
        console.error(`[UPLOAD] ${base} -> count=${stats.itemCount} subtitle="${stats.subtitle}"`);
      }

      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(600);

      let renamedTitle = null;
      const titleCandidates = [
        page.locator('input.title-input').first(),
        page.locator('[class*="notebook-title"] input').first(),
        page.locator('input[aria-label*="título" i], input[aria-label*="title" i]').first(),
      ];
      for (const t of titleCandidates) {
        if ((await t.count()) > 0 && (await t.isVisible().catch(() => false))) {
          await t.click();
          await t.fill(DEFAULT_TITLE);
          await t.press('Enter');
          await page.waitForTimeout(1500);
          renamedTitle = await t.inputValue().catch(() => DEFAULT_TITLE);
          break;
        }
      }

      const finalStats = await getSourceStats(page);
      console.log(
        JSON.stringify(
          {
            status: 'UPDATED_EXISTING_NOTEBOOK',
            notebookUrl: page.url(),
            notebookTitle: renamedTitle || finalStats.currentTitle,
            uploaded,
            finalSourceCount: finalStats.itemCount,
            finalSubtitle: finalStats.subtitle,
            finalSourceNames: finalStats.names,
          },
          null,
          2
        )
      );
      return;
    }

    if (opts.createAndUpload) {
      const clickedCreate = await findAndClickCreateButton(page);
      if (!clickedCreate) {
        console.log(JSON.stringify({ status: 'CREATE_BUTTON_NOT_FOUND', homeInfo }, null, 2));
        process.exitCode = 1;
        return;
      }

      // Wait for navigation to /notebook/<uuid>
      await page.waitForURL(/\/notebook\/[a-f0-9-]+/i, { timeout: 30000 });
      await page.waitForTimeout(3500);
      const newNotebookUrl = page.url();

      const uploaded = [];
      for (const filePath of SOURCE_FILES) {
        const stats = await uploadSingleFile(page, filePath);
        uploaded.push({
          file: path.basename(filePath),
          itemCount: stats.itemCount,
          subtitle: stats.subtitle,
        });
        console.error(`[UPLOAD] ${path.basename(filePath)} -> count=${stats.itemCount} subtitle="${stats.subtitle}"`);
      }

      // Close any open modal before renaming
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(600);

      // Try renaming the notebook title
      let renamedTitle = null;
      const titleCandidates = [
        page.locator('input.title-input').first(),
        page.locator('[class*="notebook-title"] input').first(),
        page.locator('input[aria-label*="título" i], input[aria-label*="title" i]').first(),
      ];
      for (const t of titleCandidates) {
        if ((await t.count()) > 0 && (await t.isVisible().catch(() => false))) {
          await t.click();
          await t.fill(DEFAULT_TITLE);
          await t.press('Enter');
          await page.waitForTimeout(1500);
          renamedTitle = await t.inputValue().catch(() => DEFAULT_TITLE);
          break;
        }
      }

      const finalStats = await getSourceStats(page);
      console.log(
        JSON.stringify(
          {
            status: 'CREATED_AND_UPLOADED',
            existingNotebooksCount: homeInfo.notebooks.length,
            existingNotebooks: homeInfo.notebooks,
            newNotebookUrl,
            notebookTitle: renamedTitle || finalStats.currentTitle,
            uploaded,
            finalSourceCount: finalStats.itemCount,
            finalSubtitle: finalStats.subtitle,
            finalSourceNames: finalStats.names,
          },
          null,
          2
        )
      );
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('[SYNC_GOOGLE_NOTEBOOK_ERROR]', err?.message || err);
  process.exit(1);
});
