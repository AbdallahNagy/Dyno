// Makes the store images in store/images/ from the built extension.
//
// Loads dist/ into Microsoft Edge with desktop's Playwright, opens a fake
// Dynamics 365 form (store/screenshots/fake-dynamics.html) at a dynamics.com
// URL so the content scripts run, and takes 1280×800 screenshots of each
// feature. Then renders the promo tile, the store logo and the 128 px icon.
// Nothing goes to the network: every request is answered here.
//
//   npm run build && npm run screenshots         (or: npm run screenshots)
//   npm run screenshots -- --headed              to watch it
//
// Needs `npm install` in desktop/ for Playwright, and Microsoft Edge.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const out = join(root, 'store', 'images')
const headed = process.argv.includes('--headed')

if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/ is missing. Run `npm run build` first.')
  process.exit(1)
}

let playwright
try {
  playwright = createRequire(join(root, '..', 'desktop', 'package.json'))('playwright')
} catch {
  console.error("Playwright isn't installed. Run `npm install` in desktop/ first.")
  process.exit(1)
}

mkdirSync(out, { recursive: true })

const ORG = 'https://contoso.crm.dynamics.com'
const RECORD_URL = `${ORG}/main.aspx?appid=1c3f2a8e-5b7d-4e9f-a1c2-3d4e5f6a7b8c&pagetype=entityrecord&etn=account&id=3f2504e0-4f89-41d3-9a0c-0305e82c3301`
const VIEWPORT = { width: 1280, height: 800 }
const fakePage = readFileSync(join(root, 'store', 'screenshots', 'fake-dynamics.html'), 'utf8')
const iconSvg = readFileSync(join(root, '..', 'desktop', 'src', 'ui', 'assets', 'icons', 'dyno-icon.svg'), 'utf8')

// Extensions need a persistent profile. Edge loads unpacked extensions from the command line.
async function openForm(scale) {
  const context = await playwright.chromium.launchPersistentContext(join(tmpdir(), `dyno-lens-shots-${process.pid}-${scale}`), {
    channel: 'msedge',
    headless: !headed,
    viewport: VIEWPORT,
    deviceScaleFactor: scale,
    colorScheme: 'light',
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--hide-scrollbars'],
  })
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== ORG) return route.abort()
    // The Open menu's one request: the table's metadata id.
    if (url.pathname.startsWith('/api/data/')) {
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ MetadataId: '70816501-edb9-4740-a16c-6a5efbc05d84' }) })
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fakePage })
  })
  const page = context.pages()[0] ?? (await context.newPage())
  await page.goto(RECORD_URL)
  const bar = page.getByRole('toolbar', { name: 'Dyno Lens' })
  try {
    await bar.waitFor({ timeout: 15_000 })
  } catch (error) {
    await context.close()
    throw new Error("The pill bar didn't appear. Edge may not have loaded the extension from --load-extension.", { cause: error })
  }
  return { context, page, bar }
}

// Two unsaved changes, so the Fields button shows a count.
const editFields = (page) =>
  page.evaluate(() => {
    const xrm = /** @type {any} */ (window).Xrm
    xrm.Page.getAttribute('telephone1').__edit('+1 425 555 0199')
    xrm.Page.getAttribute('industrycode').__edit(6)
  })

const { context, page, bar } = await openForm(1)
try {
  const button = (name) => bar.getByRole('button', { name, exact: true })
  const press = async (name, pressed) => {
    const toggle = button(name)
    if ((await toggle.getAttribute('aria-pressed')) !== String(pressed)) await toggle.click()
    await page.waitForFunction(
      ([label, value]) => {
        const shadow = document.getElementById('dyno-lens-root')?.shadowRoot
        const match = [...(shadow?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label)
        return match?.getAttribute('aria-pressed') === value
      },
      [name, String(pressed)],
    )
  }
  const settle = async () => {
    await page.mouse.move(VIEWPORT.width - 2, 120)
    // The page script ticks once a second; give it two to redraw badges and outlines.
    await page.waitForTimeout(2200)
  }
  const shoot = (name) => page.screenshot({ path: join(out, name) })

  // 1. Names
  await press('Names', true)
  await page.locator('[data-dyno-lens-name]').first().waitFor()
  await settle()
  await shoot('1-names.png')

  // 2. God mode
  await press('Names', false)
  await press('God mode', true)
  await page.locator('[data-dyno-lens-mark]').first().waitFor()
  await settle()
  await shoot('2-god-mode.png')
  await press('God mode', false)

  // 3. Fields, with two unsaved changes and a choice's options open.
  await editFields(page)
  await press('Names', true)
  await bar.getByRole('button', { name: /^Fields/ }).click()
  const popover = page.getByRole('dialog', { name: 'Fields' })
  await popover.waitFor()
  await popover.getByRole('button', { name: 'Options for Industry' }).click()
  const options = popover.getByRole('list', { name: 'Options for Industry' })
  await options.getByRole('listitem').filter({ hasText: 'Manufacturing' }).waitFor()
  await options.evaluate((list) => list.scrollIntoView({ block: 'end' }))
  await page.mouse.move(VIEWPORT.width - 2, 120)
  await page.waitForTimeout(600)
  await shoot('3-fields.png')
  await page.keyboard.press('Escape')

  // 4. Open ↗
  await bar.getByRole('button', { name: /^Open/ }).click()
  const menu = page.getByRole('menu', { name: 'Open' })
  await menu.getByRole('menuitem', { name: /Maker portal/ }).and(page.locator(':not([aria-disabled])')).waitFor()
  await menu.getByRole('menuitem', { name: /Maker portal/ }).hover()
  await page.waitForTimeout(400)
  await shoot('4-open.png')
  await page.keyboard.press('Escape')

  // The pill bar on its own for the promo images, at 3x so it stays sharp, with the page hidden behind it.
  const pill = await (async () => {
    const sharp = await openForm(3)
    try {
      await editFields(sharp.page)
      await sharp.page.addStyleTag({ content: 'html, body { background: transparent !important; } body { visibility: hidden; }' })
      await sharp.page.mouse.move(VIEWPORT.width - 2, 120)
      await sharp.page.waitForTimeout(1200)
      return await sharp.bar.screenshot({ omitBackground: true })
    } finally {
      await sharp.context.close()
    }
  })()

  // Promo tile (Chrome small promo tile, also used by Edge), store logo and the 128 px icon.
  const art = await context.newPage()
  const render = async (html, size, file, transparent = false) => {
    await art.setViewportSize(size)
    await art.setContent(html)
    await art.evaluate(() => document.fonts.ready)
    await art.screenshot({ path: file, omitBackground: transparent })
  }
  const pillSrc = `data:image/png;base64,${pill.toString('base64')}`
  const iconSrc = `data:image/svg+xml;base64,${Buffer.from(iconSvg).toString('base64')}`
  await render(promoTile(iconSrc, pillSrc), { width: 440, height: 280 }, join(out, 'promo-small-440x280.png'))
  await render(promoMarquee(iconSrc, pillSrc), { width: 1400, height: 560 }, join(out, 'promo-marquee-1400x560.png'))
  await render(`<style>html,body{margin:0;background:transparent}</style><img src="${iconSrc}" width="300" height="300">`, { width: 300, height: 300 }, join(out, 'logo-300.png'), true)
  // Chrome's guideline for the 128 px icon: 96 px of artwork with 16 px of transparent padding.
  await render(
    `<style>html,body{margin:0;background:transparent}img{display:block;margin:16px}</style><img src="${iconSrc}" width="96" height="96">`,
    { width: 128, height: 128 },
    join(root, 'public', 'icons', 'icon-128.png'),
    true,
  )
  console.log(`Wrote the store images to ${out}`)
} finally {
  await context.close()
}

function promoStyles() {
  return `
    html, body { margin: 0; height: 100%; }
    body {
      background: radial-gradient(120% 140% at 100% 0%, #1d3350 0%, #14171c 55%);
      color: #f3f5f8;
      font-family: "Segoe UI", system-ui, sans-serif;
      display: flex; flex-direction: column; justify-content: center;
    }
    .brand { display: flex; align-items: center; }
    .name { font-weight: 700; letter-spacing: -0.02em; }
    .tag { color: #b8c0cc; }
    .pill { display: block; filter: drop-shadow(0 10px 24px rgba(0, 0, 0, 0.45)); }`
}

function promoTile(iconSrc, pillSrc) {
  return `<style>${promoStyles()}
    body { padding: 0 32px; gap: 0; }
    .brand { gap: 12px; }
    .name { font-size: 34px; }
    .tag { font-size: 16px; margin: 8px 0 26px; }
    .pill { width: 100%; max-width: 376px; }
  </style>
  <div class="brand"><img src="${iconSrc}" width="44" height="44"><span class="name">Dyno Lens</span></div>
  <p class="tag">See inside Dynamics 365 forms.</p>
  <img class="pill" src="${pillSrc}">`
}

function promoMarquee(iconSrc, pillSrc) {
  return `<style>${promoStyles()}
    body { padding: 0 96px; }
    .brand { gap: 22px; }
    .name { font-size: 76px; }
    .tag { font-size: 30px; margin: 18px 0 44px; max-width: 900px; }
    .pill { height: 64px; }
  </style>
  <div class="brand"><img src="${iconSrc}" width="92" height="92"><span class="name">Dyno Lens</span></div>
  <p class="tag">Logical names, god mode and every field's value, in one small bar on Dynamics 365 forms.</p>
  <img class="pill" src="${pillSrc}">`
}
