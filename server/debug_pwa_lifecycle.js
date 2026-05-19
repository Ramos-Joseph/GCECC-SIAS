const puppeteer = require('puppeteer');

async function verifyPWA() {
  console.log('🚀 Initializing Headless Chrome Instance...');
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox','--disable-setuid-sandbox'] });
  const page = await browser.newPage();

  page.on('console', (msg) => console.log(`[BROWSER] ${msg.text()}`));

  try {
    console.log('📡 Navigating to Portal Entry Point...');
    await page.goto('http://localhost:4100/loginPage/loginPage.html', { waitUntil: 'networkidle2', timeout: 30000 });

    console.log('⏳ Waiting for Service Worker Registration...');
    await new Promise((resolve) => setTimeout(resolve, 3000));

    console.log('🔍 Auditing Cache Storage States...');
    const cachesList = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { swSupported: false };
      const swReg = await navigator.serviceWorker.getRegistration();
      const keys = await window.caches.keys();
      return {
        swSupported: true,
        hasRegistration: !!swReg,
        activeState: swReg ? (swReg.active && swReg.active.state) : 'none',
        cacheKeys: keys
      };
    });

    console.log('\n📊 PWA ENGINE RUNTIME ANALYSIS:');
    console.log(` ├─ Service Worker Supported: ${cachesList.swSupported}`);
    console.log(` ├─ Active Registration Found: ${cachesList.hasRegistration}`);
    console.log(` ├─ Worker Lifecycle State: ${cachesList.activeState}`);
    console.log(` └─ Active Cache Buckets Found: [${cachesList.cacheKeys.join(', ')}]\n`);

  } catch (error) {
    console.error('❌ Headless Validation Failed:', error);
  } finally {
    await browser.close();
    console.log('🏁 Verification Complete. Chrome Closed.');
  }
}

verifyPWA();
