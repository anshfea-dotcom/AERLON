'use strict';
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');

// Isolated browser test: no production DB, accounts, payment requests or uploads.
module.exports = async function checkStoreTheme(browser) {
  const app = express();
  const root = path.resolve(__dirname, '../public');
  app.get('/api/products', (_req,res) => res.json({products:[]}));
  app.get('/api/auth/me', (_req,res) => res.json({authenticated:false}));
  app.get('/api/storefront/header', (_req,res) => res.json({}));
  require('../services/store/account-pages')(app);
  app.use(express.static(root));
  for (const folder of ['css','js','images']) app.use(express.static(path.join(root,'assets',folder)));
  const server = await new Promise(resolve => {
    const s=app.listen(0,'127.0.0.1',()=>resolve(s));
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const routes=['wishlist','customer-care','return-refund-policy','track-order','style-studio','visual-search','virtual-try-on'];
  try {
    for (const width of [320,390,1440]) {
      for (const theme of ['light','dark']) {
        const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
        try {
          await context.addInitScript(v=>localStorage.setItem('aerlon_theme_v1',JSON.stringify(v)),theme);
          await context.route('**/*',r=>r.request().url().startsWith(origin+'/') ? r.continue() : r.abort());
          const page=await context.newPage();
          for (const route of routes) {
            await page.goto(origin+'/'+route+'.html');
            const actual=await page.evaluate(()=>({
              theme:document.documentElement.dataset.aerlonTheme,
              colour:getComputedStyle(document.body).color,
              background:getComputedStyle(document.body).backgroundColor,
              font:getComputedStyle(document.body).fontFamily,
              width:document.documentElement.scrollWidth,
              header:!![...document.body.children].find(e=>e.shadowRoot?.querySelector('#storeHeader'))
            }));
            assert.equal(actual.theme,theme,route);
            assert.equal(actual.background,theme==='dark'?'rgb(21, 21, 21)':'rgb(250, 249, 246)',route);
            assert.equal(actual.colour,theme==='dark'?'rgb(244, 240, 233)':'rgb(23, 23, 23)',route);
            assert.match(actual.font,/Inter/,route);
            assert.ok(actual.header,route+' missing shared header');
            assert.ok(actual.width<=width+1,route+' overflows at '+width+': '+actual.width);
            if(route==='style-studio'){
              await page.locator('#occasionChoices [data-value=wedding]').click();
              await page.locator('#next').click();await page.locator('#styleChoices [data-value=smart]').click();
              await page.locator('#next').click();await page.locator('#fitChoices [data-value=tailored]').click();
              await page.locator('#next').click();assert.equal(await page.locator('#stepLabel').textContent(),'Step 04 of 04');
              await page.locator('#next').click();
              assert.match(await page.locator('#summary').textContent(),/Wedding.*Smart casual.*Tailored fit/);
            }
          }
          for (const route of ['login','signup','reset-password']) {
            await page.goto(origin+'/'+route+'.html');
            assert.equal(await page.locator('body').getAttribute('data-store-page'),'account');
            assert.equal(await page.locator('.auth-form:not([hidden])').count(),1);
            assert.equal(await page.evaluate(()=>document.documentElement.dataset.aerlonTheme),undefined);
          }
          console.log('PASS storefront theme '+theme+' at '+width+'px');
        } finally { await context.close(); }
      }
    }
  } finally { await new Promise(resolve=>server.close(resolve)); }
};
