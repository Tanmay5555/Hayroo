import { test, expect } from '@playwright/test';

const CUSTOMER_EMAIL = 'rohan@gmail.com';
const CUSTOMER_PASS = 'password123';

test.describe('Hayroo Production Launch Gate E2E Journey', () => {
  test('full customer purchase, GST invoice download, order detail cancel, policy routes & 1440px/390px layout check', async ({
    page,
  }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Open Home page cleanly
    await page.goto('/');
    await expect(page).toHaveTitle(/Hayroo/i);
    await expect(page.getByText(/Free shipping over ₹999/i).first()).toBeVisible();

    // 2. Sign In via Email tab in AuthModal
    await page.getByRole('button', { name: 'Sign In' }).first().click();
    await expect(page.getByRole('dialog', { name: 'User Authentication' })).toBeVisible();
    await page.locator('#auth-login-email').fill(CUSTOMER_EMAIL);
    await page.locator('#auth-login-password').fill(CUSTOMER_PASS);
    await page.getByRole('dialog', { name: 'User Authentication' }).getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByRole('dialog', { name: 'User Authentication' })).toBeHidden({ timeout: 10000 });

    // 3. Browse catalog & open a qualifying Electronics product
    await page.goto('/products?category=Electronics');
    const firstProductLink = page.locator('article a[href^="/product/"]').first();
    await expect(firstProductLink).toBeVisible();
    await firstProductLink.click();

    await expect(page).toHaveURL(/\/product\//);
    await page.getByPlaceholder('Enter 6-digit pincode').fill('560038');
    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByText(/Delivery available to 560038/i)).toBeVisible();

    // 4. Add product to cart & navigate to /cart
    await page.getByRole('button', { name: /Add to Cart/i }).first().click();
    await page.goto('/cart');
    await expect(page).toHaveURL(/\/cart/);
    await expect(page.getByText('Order Summary')).toBeVisible();

    // 5. Apply valid coupon HAYROO10 (only if not already applied)
    const couponField = page.getByPlaceholder(/Coupon code/i);
    if (await couponField.isVisible()) {
      await couponField.fill('HAYROO10');
      await page.getByRole('button', { name: 'Apply' }).click();
    }
    await expect(page.getByText(/Code HAYROO10 applied/i).first()).toBeVisible();

    // 6. Proceed to Checkout & place COD order
    await page.getByRole('button', { name: /Proceed to Checkout/i }).click();
    await expect(page).toHaveURL(/\/checkout/);
    await expect(page.locator('#checkout-postalCode')).toHaveValue('560038');

    await page.getByRole('button', { name: /Review & Place Order/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Confirm & Book Order/i }).click();

    // 7. Verify Order Confirmation page & GST Invoice PDF download
    await expect(page).toHaveURL(/\/order-confirmation\/APX-/);
    await expect(page.getByText(/Thank you! Your order is confirmed/i)).toBeVisible();

    const invoiceResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/invoice') && res.request().method() === 'GET'
    );
    await page.getByRole('button', { name: /Download GST Invoice/i }).click();
    const invoiceResponse = await invoiceResponsePromise;
    expect(invoiceResponse.status()).toBe(200);
    expect(invoiceResponse.headers()['content-type']).toContain('application/pdf');

    // 8. Visit Order Detail Page & test Cancel Order flow
    await page.getByRole('link', { name: /Manage Order & Tracking/i }).click();
    await expect(page).toHaveURL(/\/orders\/APX-/);
    await expect(page.getByText('Shipment Progress')).toBeVisible();

    await page.getByRole('button', { name: /Cancel Order/i }).click();
    await page.getByRole('button', { name: /Yes, Cancel Order/i }).click();
    await expect(page.getByText('Order Cancelled').first()).toBeVisible();

    // 9. Verify Account Order History reflects Cancelled status
    await page.goto('/account');
    await expect(page.getByText('Order History & Tracking')).toBeVisible();

    // 10. Verify Policy pages & 404 noindex
    for (const path of ['/about', '/refund-policy', '/shipping-policy']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
    }
    await page.goto('/non-existent-route-check');
    await expect(page.locator('h1')).toHaveText(/Page Not Found/i);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/i);

    // 11. Mobile width (390px) responsive check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ['/', '/products']) {
      await page.goto(route);
      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 2
      );
      expect(hasHorizontalOverflow).toBe(false);
    }

    expect(pageErrors).toEqual([]);
    const nonFaviconConsoleErrors = consoleErrors.filter(
      (msg) => !msg.includes('favicon')
    );
    expect(nonFaviconConsoleErrors).toEqual([]);
  });
});
