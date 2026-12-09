const sentMessagesForTest = [];

export const getSentMessagesForTest = () => [...sentMessagesForTest];
export const clearSentMessagesForTest = () => {
  sentMessagesForTest.length = 0;
};

const getEmailConfig = () => ({
  resendKey: process.env.RESEND_API_KEY || '',
  brevoKey: process.env.BREVO_API_KEY || '',
  sendgridKey: process.env.SENDGRID_API_KEY || '',
  fromEmail: process.env.EMAIL_FROM || 'Hayroo Marketplace <no-reply@hayroo.store>',
  fromRawEmail: process.env.EMAIL_FROM_ADDRESS || 'no-reply@hayroo.store',
  fromName: process.env.EMAIL_FROM_NAME || 'Hayroo Marketplace',
});

/**
 * Dispatches a transactional email safely via Resend, Brevo, or SendGrid HTTP APIs.
 * Never throws so an email provider outage cannot fail customer orders or signups.
 */
export const sendTransactionalEmail = async ({ to, subject, html, text, type = 'GENERIC', meta = {} }) => {
  if (!to || typeof to !== 'string' || !to.includes('@')) return false;

  const isTest = process.env.NODE_ENV === 'test';
  const cfg = getEmailConfig();

  if (isTest) {
    sentMessagesForTest.push({ channel: 'email', type, to, subject, html, text, meta, sentAt: new Date() });
  }

  try {
    if (cfg.resendKey && !isTest) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: cfg.fromEmail,
          to: [to],
          subject,
          html: html || `<p>${text || subject}</p>`,
          text: text || subject,
        }),
      });
      return resp.ok;
    }

    if (cfg.brevoKey && !isTest) {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': cfg.brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: cfg.fromName, email: cfg.fromRawEmail },
          to: [{ email: to }],
          subject,
          htmlContent: html || `<p>${text || subject}</p>`,
          textContent: text || subject,
        }),
      });
      return resp.ok;
    }

    if (cfg.sendgridKey && !isTest) {
      const resp = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: to }] }],
          from: { email: cfg.fromRawEmail, name: cfg.fromName },
          subject,
          content: [{ type: 'text/html', value: html || `<p>${text || subject}</p>` }],
        }),
      });
      return resp.ok;
    }

    if (process.env.NODE_ENV === 'production') {
      console.warn(`⚠️ Transactional email (${type}) skipped: no RESEND_API_KEY / BREVO_API_KEY / SENDGRID_API_KEY configured.`);
    }
    return isTest;
  } catch (err) {
    console.warn(`⚠️ Transactional email error (${type} -> ${to}):`, err.message);
    return false;
  }
};

export const sendPasswordResetEmail = async ({ to, fullName, resetUrl, rawToken }) =>
  sendTransactionalEmail({
    to,
    type: 'PASSWORD_RESET',
    subject: 'Reset your Hayroo password',
    html: `<p>Hello ${fullName || 'Shopper'},</p><p>Click the link below to reset your password (valid for 30 minutes):</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you did not request this, ignore this email.</p>`,
    text: `Reset your Hayroo password: ${resetUrl}`,
    meta: { rawToken, resetUrl },
  });

export const sendEmailVerificationEmail = async ({ to, fullName, verifyUrl, rawToken }) =>
  sendTransactionalEmail({
    to,
    type: 'EMAIL_VERIFICATION',
    subject: 'Verify your Hayroo email address',
    html: `<p>Welcome to Hayroo, ${fullName || 'Shopper'}!</p><p>Verify your email address by visiting:</p><p><a href="${verifyUrl}">${verifyUrl}</a></p>`,
    text: `Verify your Hayroo email: ${verifyUrl}`,
    meta: { rawToken, verifyUrl },
  });

export const sendOrderConfirmationEmail = async ({ to, fullName, order }) =>
  sendTransactionalEmail({
    to,
    type: 'ORDER_CONFIRMATION',
    subject: `Order #${order.orderId} Confirmed — Hayroo`,
    html: `<p>Hi ${fullName || 'Shopper'},</p><p>Your order <strong>#${order.orderId}</strong> for <strong>₹${Number(order.grandTotal || 0).toLocaleString('en-IN')}</strong> (${order.paymentMethod}) has been confirmed.</p>`,
    text: `Order #${order.orderId} confirmed. Total: INR ${order.grandTotal}.`,
    meta: { orderId: order.orderId, grandTotal: order.grandTotal },
  });

export const sendOrderShippedEmail = async ({ to, fullName, orderId, trackingNumber }) =>
  sendTransactionalEmail({
    to,
    type: 'ORDER_SHIPPED',
    subject: `Order #${orderId} Shipped — Hayroo`,
    html: `<p>Hi ${fullName || 'Shopper'},</p><p>Your order <strong>#${orderId}</strong> has been dispatched.${trackingNumber ? ` Tracking ID: <strong>${trackingNumber}</strong>` : ''}</p>`,
    text: `Order #${orderId} shipped.${trackingNumber ? ` Tracking: ${trackingNumber}` : ''}`,
    meta: { orderId, trackingNumber },
  });

export const sendOrderCancelledOrReturnEmail = async ({ to, fullName, orderId, type = 'ORDER_CANCELLED', reason = '' }) =>
  sendTransactionalEmail({
    to,
    type,
    subject: type === 'ORDER_CANCELLED' ? `Order #${orderId} Cancelled — Hayroo` : `Return Update for Order #${orderId} — Hayroo`,
    html: `<p>Hi ${fullName || 'Shopper'},</p><p>Update for order <strong>#${orderId}</strong>: ${reason || type}</p>`,
    text: `Update for Order #${orderId}: ${reason || type}`,
    meta: { orderId, reason },
  });

/**
 * Dispatches SMS OTP via MSG91 or Twilio HTTP API.
 * Returns { sent: boolean, configured: boolean, provider: string }.
 */
export const sendSmsOtp = async ({ phoneNumber, otp }) => {
  const isTest = process.env.NODE_ENV === 'test';
  const msg91Key = process.env.MSG91_AUTH_KEY;
  const msg91Template = process.env.MSG91_TEMPLATE_ID;
  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = process.env.TWILIO_FROM_NUMBER;

  if (isTest) {
    sentMessagesForTest.push({
      channel: 'sms',
      type: 'PHONE_OTP',
      to: phoneNumber,
      text: `Your Hayroo verification OTP is ${otp}`,
      meta: { otp },
      sentAt: new Date(),
    });
    return { sent: true, configured: true, provider: 'test' };
  }

  if (msg91Key && msg91Template) {
    const cleanPhone = String(phoneNumber).replace(/[^0-9]/g, '');
    const resp = await fetch('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        authkey: msg91Key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        template_id: msg91Template,
        mobile: cleanPhone,
        otp,
      }),
    });
    return { sent: resp.ok, configured: true, provider: 'msg91' };
  }

  if (twilioSid && twilioToken && twilioFrom) {
    const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const body = new URLSearchParams({
      To: phoneNumber,
      From: twilioFrom,
      Body: `Your Hayroo verification code is ${otp}. Valid for 5 minutes.`,
    });
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    return { sent: resp.ok, configured: true, provider: 'twilio' };
  }

  return { sent: false, configured: false, provider: 'none' };
};
