
// AL-AMIN LUXE GROUP
// Secure backend: Paystack, Resend, Referrals,
// Loyalty Points, Price Alerts and Customer Support.
// P3: Automatic payment and order status emails.
// P3.5: Customer Wishlist.
// P3.6: Customer Price-Drop Alerts.

const SUPABASE_URL = "https://femycverzmrofyxaipgm.supabase.co";

function reply(data, status = 200) {
  return Response.json(data, { status });
}

function dbHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    ...extra
  };
}

async function getCustomer(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();

  if (!token) throw new Error("Please log in first.");
  if (!env.SUPABASE_ANON_KEY) {
    throw new Error("SUPABASE_ANON_KEY is missing.");
  }

  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    throw new Error("Your login session could not be verified.");
  }

  const customer = await response.json();

  if (!customer.id || !customer.email) {
    throw new Error("Customer account could not be verified.");
  }

  return { customer, token };
}

function readPrice(price) {
  const cleaned = String(price ?? "")
    .replace(/₦|NGN/gi, "")
    .replace(/,/g, "")
    .trim();

  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    throw new Error("This product has no valid fixed price.");
  }

  const amount = Number(cleaned);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("This product does not have a valid price.");
  }

  return amount;
}

// Use the numeric database price whenever available.
// Fall back to the displayed text price for older listings.
function getListingPrice(listing) {
  const numericPrice = Number(listing?.price_amount);

  if (
    listing?.price_amount !== null &&
    listing?.price_amount !== undefined &&
    Number.isFinite(numericPrice) &&
    numericPrice > 0
  ) {
    return numericPrice;
  }

  return readPrice(listing?.price);
}

function isValidUUID(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    String(value || "")
  );
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function sendEmail(env, to, subject, html) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error("Email service configuration is incomplete.");
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL,
      to: [to],
      subject,
      html
    })
  });

  const result = await response.json();

  if (!response.ok) {
    console.error("Resend error:", result);
    throw new Error(result.message || "Email could not be sent.");
  }

  return result;
}

async function getAccountEmail(env, userId) {
  const response = await fetch(
    `${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
    { headers: dbHeaders(env) }
  );

  if (!response.ok) {
    console.error("Customer email lookup error:", await response.text());
    throw new Error("Could not retrieve customer email.");
  }

  const account = await response.json();

  if (!account.email) {
    throw new Error("Customer email is unavailable.");
  }

  return account.email;
}

// --------------------------------------------------
// EMAIL TEMPLATE: PAYMENT CONFIRMATION
// --------------------------------------------------

async function sendPaymentConfirmationEmail(env, order) {
  const email = await getAccountEmail(env, order.user_id);
  const amount = Number(order.total_amount);

  await sendEmail(
    env,
    email,
    "Payment confirmed - AL-AMIN LUXE GROUP",
    `
      <div style="font-family:Arial,sans-serif;color:#172b38;max-width:600px;margin:auto">
        <h2>AL-AMIN LUXE GROUP</h2>
        <h3>Payment successfully confirmed!</h3>
        <p>Dear ${escapeHtml(order.customer_name || "Customer")},</p>
        <p>We have successfully verified your payment. Thank you for shopping with us.</p>
        <div style="background:#f3f6f8;padding:18px;border-radius:8px">
          <p>Order number: <strong>${escapeHtml(order.order_number || order.id)}</strong></p>
          <p>Product: <strong>${escapeHtml(order.product_name || "Your order")}</strong></p>
          <p>Quantity: <strong>${escapeHtml(order.quantity || 1)}</strong></p>
          <p>Amount paid: <strong>₦${amount.toLocaleString("en-NG")}</strong></p>
          <p>Payment status: <strong>PAID</strong></p>
        </div>
        <p>You can view your order in your customer dashboard.</p>
        <p><a href="https://frosty-band-2854.muhammadmalamin475.workers.dev/account.html">Open Customer Dashboard</a></p>
        <p>Where Excellence Meets Elegance.</p>
      </div>
    `
  );
}

// --------------------------------------------------
// EMAIL TEMPLATE: AUTOMATIC ORDER STATUS UPDATES
// --------------------------------------------------

async function sendOrderStatusEmailWebhook(request, env) {
  const secret = env.ORDER_STATUS_WEBHOOK_SECRET;

  if (!secret) {
    throw new Error("ORDER_STATUS_WEBHOOK_SECRET is missing.");
  }

  const authorization = request.headers.get("Authorization") || "";

  if (authorization !== `Bearer ${secret}`) {
    return reply({
      success: false,
      message: "Not authorized."
    }, 401);
  }

  const payload = await request.json();
  const order = payload.record;
  const previous = payload.old_record;

  if (!order || !order.id || !order.user_id) {
    return reply({
      success: false,
      message: "Invalid order information."
    }, 400);
  }

  const newStatus = String(order.order_status || "").toLowerCase();
  const oldStatus = String(previous?.order_status || "").toLowerCase();

  if (newStatus === oldStatus) {
    return reply({
      success: true,
      message: "No order status change."
    });
  }

  const messages = {
    processing: {
      subject: "Your order is being processed",
      heading: "Your order is being prepared.",
      description: "Our team is working on your order."
    },
    shipped: {
      subject: "Your order has been shipped",
      heading: "Your order is on its way!",
      description: "Your order has been dispatched."
    },
    delivered: {
      subject: "Your order has been delivered",
      heading: "Your order has arrived!",
      description: "Your order has been marked as delivered."
    },
    cancelled: {
      subject: "Your order has been cancelled",
      heading: "Your order was cancelled.",
      description: "Please contact our support team if you need assistance."
    }
  };

  const update = messages[newStatus];

  if (!update) {
    return reply({
      success: true,
      message: "No email configured for this status."
    });
  }

  const email = await getAccountEmail(env, order.user_id);

  await sendEmail(
    env,
    email,
    `AL-AMIN LUXE GROUP: ${update.subject}`,
    `
      <div style="font-family:Arial,sans-serif;color:#172b38;max-width:600px;margin:auto">
        <h2>AL-AMIN LUXE GROUP</h2>
        <h3>${update.heading}</h3>
        <p>${update.description}</p>
        <div style="background:#f3f6f8;padding:18px;border-radius:8px">
          <p>Order number: <strong>${escapeHtml(order.order_number || order.id)}</strong></p>
          <p>Product: <strong>${escapeHtml(order.product_name || "Your order")}</strong></p>
          <p>Status: <strong>${escapeHtml(newStatus.toUpperCase())}</strong></p>
        </div>
        <p><a href="https://frosty-band-2854.muhammadmalamin475.workers.dev/account.html">View your order</a></p>
        <p>Where Excellence Meets Elegance.</p>
      </div>
    `
  );

  return reply({
    success: true,
    message: "Order status email sent."
  });
}

// --------------------------------------------------
// P3.5: CUSTOMER WISHLIST
// --------------------------------------------------

async function getWishlist(request, env) {
  const { customer } = await getCustomer(request, env);

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_wishlist?user_id=eq.${encodeURIComponent(customer.id)}&select=id,listing_id,created_at,listing:listings!customer_wishlist_listing_fkey(id,title,price,category,status,description,location,condition,image_urls)&order=created_at.desc`,
    { headers: dbHeaders(env) }
  );

  if (!response.ok) {
    const errorText = await response.text();

    console.error("Wishlist load error:", {
      status: response.status,
      error: errorText
    });

    return reply({
      success: false,
      message: `Could not load your wishlist (HTTP ${response.status}).`,
      details: errorText.slice(0, 700)
    }, 500);
  }

  const items = await response.json();

  return reply({
    success: true,
    wishlist: items
  });
}

async function updateWishlist(request, env, remove = false) {
  const { customer } = await getCustomer(request, env);

  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is missing in Cloudflare.");
  }

  const body = await request.json();
  const listingId = String(body.listingId || "").trim();

  if (!isValidUUID(listingId)) {
    return reply({
      success: false,
      message: "A valid product ID is required."
    }, 400);
  }

  const userId = encodeURIComponent(customer.id);
  const productId = encodeURIComponent(listingId);

  if (remove) {
    const response = await fetch(
      `${SUPABASE_URL}/rest/v1/customer_wishlist?user_id=eq.${userId}&listing_id=eq.${productId}`,
      {
        method: "DELETE",
        headers: dbHeaders(env)
      }
    );

    if (!response.ok) {
      const errorText = await response.text();

      console.error("Wishlist removal error:", {
        status: response.status,
        error: errorText
      });

      return reply({
        success: false,
        message: `Wishlist removal failed (HTTP ${response.status}).`,
        details: errorText.slice(0, 700)
      }, 500);
    }

    return reply({
      success: true,
      message: "Product removed from your wishlist."
    });
  }

  const listingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/listings?id=eq.${productId}&select=id`,
    { headers: dbHeaders(env) }
  );

  if (!listingResponse.ok) {
    const errorText = await listingResponse.text();

    console.error("Wishlist product check error:", {
      status: listingResponse.status,
      error: errorText
    });

    return reply({
      success: false,
      message: "Could not verify this product.",
      details: errorText.slice(0, 700)
    }, 500);
  }

  const listings = await listingResponse.json();

  if (!listings.length) {
    return reply({
      success: false,
      message: "This product could not be found."
    }, 404);
  }

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_wishlist?on_conflict=user_id,listing_id`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "resolution=ignore-duplicates,return=minimal"
      }),
      body: JSON.stringify({
        user_id: customer.id,
        listing_id: listingId
      })
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    let databaseError = {};

    try {
      databaseError = JSON.parse(errorText);
    } catch {
      databaseError = { message: errorText };
    }

    console.error("Wishlist save database error:", {
      status: response.status,
      code: databaseError.code || null,
      message: databaseError.message || errorText,
      details: databaseError.details || null,
      hint: databaseError.hint || null
    });

    return reply({
      success: false,
      message: `Wishlist save failed (HTTP ${response.status}).`,
      details: databaseError.message || errorText,
      code: databaseError.code || null,
      hint: databaseError.hint || null
    }, 500);
  }

  return reply({
    success: true,
    message: "Product saved to your wishlist."
  });
}

// --------------------------------------------------
// P3.6: CUSTOMER PRICE-DROP ALERTS
// --------------------------------------------------

// GET /api/price-alerts
// Customers can only view their own alerts.

async function getCustomerPriceAlerts(request, env) {
  const { customer } = await getCustomer(request, env);

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_price_alerts?user_id=eq.${encodeURIComponent(customer.id)}&select=id,user_id,listing_id,target_price,is_active,created_at,last_notified_at&order=created_at.desc`,
    { headers: dbHeaders(env) }
  );

  if (!response.ok) {
    console.error("Price alert load error:", await response.text());

    throw new Error("Could not load your price alerts.");
  }

  const alerts = await response.json();

  const enrichedAlerts = await Promise.all(
    alerts.map(async (alert) => {
      try {
        const listingResponse = await fetch(
          `${SUPABASE_URL}/rest/v1/listings?id=eq.${encodeURIComponent(alert.listing_id)}&select=id,title,price,price_amount,status,image_urls`,
          { headers: dbHeaders(env) }
        );

        if (!listingResponse.ok) {
          return { ...alert, listing: null };
        }

        const listings = await listingResponse.json();

        return {
          ...alert,
          listing: listings[0] || null
        };
      } catch (error) {
        console.error("Price alert listing lookup error:", error);

        return { ...alert, listing: null };
      }
    })
  );

  return reply({
    success: true,
    alerts: enrichedAlerts
  });
}

// POST /api/price-alerts
// Body: { listingId, targetPrice }

async function createCustomerPriceAlert(request, env) {
  const { customer } = await getCustomer(request, env);

  const body = await request.json();

  const listingId = String(body.listingId || "").trim();
  const targetPrice = Number(body.targetPrice);

  if (!isValidUUID(listingId)) {
    return reply({
      success: false,
      message: "A valid product ID is required."
    }, 400);
  }

  if (
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0 ||
    targetPrice > 1000000000000
  ) {
    return reply({
      success: false,
      message: "Enter a valid target price."
    }, 400);
  }

  const listingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/listings?id=eq.${encodeURIComponent(listingId)}&select=id,title,price,price_amount,status`,
    { headers: dbHeaders(env) }
  );

  if (!listingResponse.ok) {
    console.error("Price alert product check error:", await listingResponse.text());

    throw new Error("Could not verify this product.");
  }

  const listings = await listingResponse.json();
  const listing = listings[0];

  if (!listing) {
    return reply({
      success: false,
      message: "This product could not be found."
    }, 404);
  }

  if (listing.status !== "available") {
    return reply({
      success: false,
      message: "Price alerts are only available for products currently available."
    }, 400);
  }

  let currentPrice;

  try {
    currentPrice = getListingPrice(listing);
  } catch {
    return reply({
      success: false,
      message: "This product does not have a valid price for alerts."
    }, 400);
  }

  if (targetPrice >= currentPrice) {
    return reply({
      success: false,
      message: "Your target price must be lower than the current product price."
    }, 400);
  }

  // Avoid creating duplicate active alerts for the same customer and product.
  const existingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_price_alerts?user_id=eq.${encodeURIComponent(customer.id)}&listing_id=eq.${encodeURIComponent(listingId)}&is_active=eq.true&select=id,target_price`,
    { headers: dbHeaders(env) }
  );

  if (!existingResponse.ok) {
    console.error("Existing price alert lookup error:", await existingResponse.text());

    throw new Error("Could not check your existing price alerts.");
  }

  const existingAlerts = await existingResponse.json();

  if (existingAlerts.length) {
    return reply({
      success: false,
      message: "You already have an active price alert for this product. Remove it first if you want to set a different target price."
    }, 409);
  }

  const insertResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_price_alerts`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "return=representation"
      }),
      body: JSON.stringify({
        user_id: customer.id,
        listing_id: listingId,
        target_price: targetPrice,
        is_active: true
      })
    }
  );

  if (!insertResponse.ok) {
    const errorText = await insertResponse.text();

    console.error("Price alert creation error:", errorText);

    return reply({
      success: false,
      message: "Could not save your price alert.",
      details: errorText.slice(0, 500)
    }, 500);
  }

  const savedAlerts = await insertResponse.json();

  return reply({
    success: true,
    message: "Your price-drop alert has been created.",
    alert: savedAlerts[0] || null,
    current_price: currentPrice
  });
}

// POST /api/price-alerts/remove
// Body: { alertId }
// Only the owner can remove their alert.

async function removeCustomerPriceAlert(request, env) {
  const { customer } = await getCustomer(request, env);

  const body = await request.json();
  const alertId = Number(body.alertId);

  if (!Number.isSafeInteger(alertId) || alertId <= 0) {
    return reply({
      success: false,
      message: "A valid price alert ID is required."
    }, 400);
  }

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_price_alerts?id=eq.${encodeURIComponent(alertId)}&user_id=eq.${encodeURIComponent(customer.id)}`,
    {
      method: "DELETE",
      headers: dbHeaders(env)
    }
  );

  if (!response.ok) {
    console.error("Price alert removal error:", await response.text());

    throw new Error("Could not remove your price alert.");
  }

  return reply({
    success: true,
    message: "Your price alert has been removed."
  });
}

// --------------------------------------------------
// PROCESS PRICE ALERTS
// Protected cron endpoint.
// POST /api/price-alerts/process
// Authorization: Bearer PRICE_ALERT_CRON_SECRET
// --------------------------------------------------

async function processPriceAlerts(request, env) {
  const secret = env.PRICE_ALERT_CRON_SECRET;

  if (!secret) {
    throw new Error("PRICE_ALERT_CRON_SECRET is not configured.");
  }

  const supplied = request.headers.get("Authorization") || "";

  if (supplied !== `Bearer ${secret}`) {
    return reply({
      success: false,
      message: "Not authorized."
    }, 401);
  }

  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error("Email service configuration is incomplete.");
  }

  const alertsResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_price_alerts?is_active=eq.true&select=id,user_id,listing_id,target_price,last_notified_at`,
    { headers: dbHeaders(env) }
  );

  if (!alertsResponse.ok) {
    throw new Error("Could not load price alerts.");
  }

  const alerts = await alertsResponse.json();

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const alert of alerts) {
    try {
      const listingResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/listings?id=eq.${encodeURIComponent(alert.listing_id)}&select=id,title,price,price_amount,status`,
        { headers: dbHeaders(env) }
      );

      if (!listingResponse.ok) {
        failed++;
        continue;
      }

      const listings = await listingResponse.json();
      const listing = listings[0];

      if (!listing || listing.status !== "available") {
        skipped++;
        continue;
      }

      const currentPrice = getListingPrice(listing);
      const targetPrice = Number(alert.target_price);

      if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
        failed++;
        continue;
      }

      if (currentPrice > targetPrice) {
        skipped++;
        continue;
      }

      const email = await getAccountEmail(env, alert.user_id);

      await sendEmail(
        env,
        email,
        `Price alert: ${listing.title}`,
        `
          <div style="font-family:Arial,sans-serif;color:#172b38;max-width:600px;margin:auto">
            <h2>AL-AMIN LUXE GROUP</h2>
            <h3>Your price alert has been reached!</h3>
            <p>The product you saved has reached your target price.</p>
            <div style="background:#f3f6f8;padding:18px;border-radius:8px">
              <p>Product: <strong>${escapeHtml(listing.title)}</strong></p>
              <p>Current price: <strong>₦${currentPrice.toLocaleString("en-NG")}</strong></p>
              <p>Your target price: <strong>₦${targetPrice.toLocaleString("en-NG")}</strong></p>
            </div>
            <p><a href="https://frosty-band-2854.muhammadmalamin475.workers.dev/">Visit AL-AMIN LUXE GROUP</a></p>
            <p>Where Excellence Meets Elegance.</p>
          </div>
        `
      );

      const updateResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/customer_price_alerts?id=eq.${encodeURIComponent(alert.id)}&is_active=eq.true`,
        {
          method: "PATCH",
          headers: dbHeaders(env),
          body: JSON.stringify({
            is_active: false,
            last_notified_at: new Date().toISOString()
          })
        }
      );

      if (!updateResponse.ok) {
        throw new Error("Could not mark the price alert as sent.");
      }

      sent++;
    } catch (error) {
      console.error("Price alert error:", error);
      failed++;
    }
  }

  return reply({
    success: true,
    checked: alerts.length,
    emails_sent: sent,
    skipped,
    failed
  });
}

// --------------------------------------------------
// PAYSTACK INITIALIZATION
// --------------------------------------------------

async function initializePayment(request, env) {
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new Error("PAYSTACK_SECRET_KEY is missing.");
  }

  const { customer } = await getCustomer(request, env);
  const body = await request.json();

  const listingId = String(body.listingId || "").trim();
  const quantity = Number(body.quantity);
  const customerName = String(body.customerName || "").trim();
  const customerPhone = String(body.customerPhone || "").trim();
  const deliveryAddress = String(body.deliveryAddress || "").trim();

  if (!listingId || !customerName || !customerPhone || !deliveryAddress) {
    return reply({
      success: false,
      message: "Please complete all order details."
    }, 400);
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    return reply({
      success: false,
      message: "Quantity must be between 1 and 50."
    }, 400);
  }

  const listingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/listings?id=eq.${encodeURIComponent(listingId)}&status=eq.available&select=id,title,price,category`,
    { headers: dbHeaders(env) }
  );

  if (!listingResponse.ok) {
    console.error("Availability error:", await listingResponse.text());
    throw new Error("Could not check product availability.");
  }

  const listings = await listingResponse.json();
  const listing = listings[0];

  if (!listing) {
    return reply({
      success: false,
      message: "This product is no longer available."
    }, 404);
  }

  if (!["phone", "luxury", "car"].includes(listing.category)) {
    return reply({
      success: false,
      message: "Online payment is not available for this category."
    }, 400);
  }

  const totalAmount =
    Math.round(readPrice(listing.price) * quantity * 100) / 100;

  const amountInKobo = Math.round(totalAmount * 100);

  if (!Number.isSafeInteger(amountInKobo) || amountInKobo <= 0) {
    throw new Error("The order amount is invalid.");
  }

  const orderNumber = "AL-" +
    crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();

  const orderResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_orders`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "return=representation"
      }),
      body: JSON.stringify({
        user_id: customer.id,
        order_number: orderNumber,
        product_name: listing.title,
        quantity,
        total_amount: totalAmount,
        payment_status: "pending",
        order_status: "processing",
        customer_name: customerName,
        customer_phone: customerPhone,
        delivery_address: deliveryAddress,
        listing_id: listing.id,
        payment_currency: "NGN"
      })
    }
  );

  if (!orderResponse.ok) {
    console.error("Order creation failed:", await orderResponse.text());
    throw new Error("Could not create your order.");
  }

  const orders = await orderResponse.json();
  const order = orders[0];

  if (!order) throw new Error("The order could not be saved.");

  const reference = "ALAMIN_" +
    crypto.randomUUID().replace(/-/g, "");

  const paystackResponse = await fetch(
    "https://api.paystack.co/transaction/initialize",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: customer.email,
        amount: amountInKobo,
        currency: "NGN",
        reference,
        callback_url: new URL(
          "/api/paystack/callback",
          request.url
        ).toString(),
        metadata: {
          order_id: order.id,
          order_number: orderNumber,
          customer_id: customer.id
        }
      })
    }
  );

  const payment = await paystackResponse.json();

  if (!paystackResponse.ok || !payment.status ||
      !payment.data?.authorization_url) {
    await fetch(
      `${SUPABASE_URL}/rest/v1/customer_orders?id=eq.${encodeURIComponent(order.id)}`,
      {
        method: "PATCH",
        headers: dbHeaders(env),
        body: JSON.stringify({ payment_status: "failed" })
      }
    );

    throw new Error(
      payment.message || "Paystack could not start payment."
    );
  }

  const updateResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_orders?id=eq.${encodeURIComponent(order.id)}`,
    {
      method: "PATCH",
      headers: dbHeaders(env),
      body: JSON.stringify({ payment_reference: reference })
    }
  );

  if (!updateResponse.ok) {
    throw new Error("Could not save the payment reference. Contact support.");
  }

  return reply({
    success: true,
    authorization_url: payment.data.authorization_url,
    order_number: orderNumber
  });
}

// --------------------------------------------------
// LOYALTY POINTS
// Referral bonuses are handled ONLY by the database
// trigger award_referral_rewards_after_payment().
// --------------------------------------------------

async function awardLoyalty(
  env,
  userId,
  transactionId,
  points,
  description
) {
  const safePoints = Math.floor(Number(points));

  if (!Number.isSafeInteger(safePoints) || safePoints <= 0) {
    return;
  }

  const orderKey = String(transactionId);

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/loyalty_transactions`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "return=minimal"
      }),
      body: JSON.stringify({
        user_id: userId,
        points: safePoints,
        description,
        order_id: orderKey
      })
    }
  );

  if (response.ok) return;

  const existingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/loyalty_transactions?user_id=eq.${encodeURIComponent(userId)}&order_id=eq.${encodeURIComponent(orderKey)}&select=id`,
    { headers: dbHeaders(env) }
  );

  if (existingResponse.ok) {
    const existing = await existingResponse.json();
    if (existing.length) return;
  }

  console.error("Loyalty award error:", await response.text());
  throw new Error("Could not record loyalty points.");
}

async function processVerifiedOrder(env, order) {
  const amount = Number(order.total_amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid order amount for loyalty calculation.");
  }

  const purchasePoints = Math.floor(amount / 1000) * 10;

  if (purchasePoints > 0) {
    await awardLoyalty(
      env,
      order.user_id,
      `PURCHASE-${order.id}`,
      purchasePoints,
      "Loyalty points for a verified purchase"
    );
  }

  // Referral rewards are handled by the database trigger.
}

// --------------------------------------------------
// PAYSTACK VERIFICATION
// --------------------------------------------------

async function verifyPayment(reference, env) {
  if (!env.PAYSTACK_SECRET_KEY) {
    throw new Error("PAYSTACK_SECRET_KEY is missing.");
  }

  const response = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: {
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`
      }
    }
  );

  const result = await response.json();

  if (!response.ok || !result.status || !result.data) {
    throw new Error("Payment verification failed.");
  }

  const payment = result.data;

  const orderResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_orders?payment_reference=eq.${encodeURIComponent(reference)}&select=id,user_id,total_amount,payment_status,payment_currency,order_number,product_name,quantity,customer_name`,
    { headers: dbHeaders(env) }
  );

  if (!orderResponse.ok) {
    throw new Error("Could not locate the order.");
  }

  const orders = await orderResponse.json();
  const order = orders[0];

  if (!order) {
    throw new Error("No order matches this payment reference.");
  }

  const expectedKobo = Math.round(Number(order.total_amount) * 100);

  if (
    payment.status !== "success" ||
    payment.currency !== "NGN" ||
    payment.amount !== expectedKobo
  ) {
    return false;
  }

  if (payment.metadata && typeof payment.metadata === "object") {
    if (
      payment.metadata.order_id &&
      String(payment.metadata.order_id) !== String(order.id)
    ) {
      throw new Error("Payment order verification mismatch.");
    }

    if (
      payment.metadata.customer_id &&
      payment.metadata.customer_id !== order.user_id
    ) {
      throw new Error("Payment customer verification mismatch.");
    }
  }

  const newlyPaid = order.payment_status !== "paid";

  if (newlyPaid) {
    const updateResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/customer_orders?id=eq.${encodeURIComponent(order.id)}&payment_status=neq.paid`,
      {
        method: "PATCH",
        headers: dbHeaders(env),
        body: JSON.stringify({
          payment_status: "paid",
          paid_at: new Date().toISOString(),
          payment_currency: "NGN"
        })
      }
    );

    if (!updateResponse.ok) {
      console.error(
        "Payment status update error:",
        await updateResponse.text()
      );
      throw new Error("Could not update the verified payment.");
    }

    try {
      await sendPaymentConfirmationEmail(env, order);
    } catch (error) {
      console.error("Payment confirmation email error:", error);
    }
  }

  try {
    await processVerifiedOrder(env, order);
  } catch (error) {
    console.error("Post-payment loyalty error:", error);
  }

  return true;
}

// --------------------------------------------------
// CUSTOMER REFERRAL CODE
// --------------------------------------------------

async function getOrCreateReferral(request, env) {
  const { customer } = await getCustomer(request, env);

  const existingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_referrals?user_id=eq.${encodeURIComponent(customer.id)}&select=referral_code`,
    { headers: dbHeaders(env) }
  );

  if (!existingResponse.ok) {
    throw new Error("Could not load your referral account.");
  }

  const existing = await existingResponse.json();

  if (existing.length) {
    return reply({
      success: true,
      referral_code: existing[0].referral_code
    });
  }

  const code = "AL" +
    crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();

  const insertResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_referrals`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "return=representation"
      }),
      body: JSON.stringify({
        user_id: customer.id,
        referral_code: code
      })
    }
  );

  if (!insertResponse.ok) {
    const retry = await fetch(
      `${SUPABASE_URL}/rest/v1/customer_referrals?user_id=eq.${encodeURIComponent(customer.id)}&select=referral_code`,
      { headers: dbHeaders(env) }
    );

    const rows = retry.ok ? await retry.json() : [];

    if (rows.length) {
      return reply({
        success: true,
        referral_code: rows[0].referral_code
      });
    }

    throw new Error("Could not create your referral code.");
  }

  const savedRows = await insertResponse.json();

  if (!savedRows.length) {
    throw new Error("Your referral code could not be confirmed.");
  }

  return reply({
    success: true,
    referral_code: savedRows[0].referral_code
  });
}

// --------------------------------------------------
// CLAIM A REFERRAL CODE
// --------------------------------------------------

async function claimReferral(request, env) {
  const { customer } = await getCustomer(request, env);
  const body = await request.json();

  const code = String(body.referralCode || "")
    .trim()
    .toUpperCase();

  if (!code || code.length > 30) {
    return reply({
      success: false,
      message: "Enter a valid referral code."
    }, 400);
  }

  const ownerResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_referrals?referral_code=eq.${encodeURIComponent(code)}&select=user_id,referral_code`,
    { headers: dbHeaders(env) }
  );

  if (!ownerResponse.ok) {
    throw new Error("Could not verify this referral code.");
  }

  const owners = await ownerResponse.json();
  const owner = owners[0];

  if (!owner) {
    return reply({
      success: false,
      message: "This referral code does not exist."
    }, 404);
  }

  if (owner.user_id === customer.id) {
    return reply({
      success: false,
      message: "You cannot use your own referral code."
    }, 400);
  }

  const existingResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/referral_rewards?referred_user_id=eq.${encodeURIComponent(customer.id)}&select=id`,
    { headers: dbHeaders(env) }
  );

  if (!existingResponse.ok) {
    throw new Error("Could not check your referral history.");
  }

  const existingRows = await existingResponse.json();

  if (existingRows.length) {
    return reply({
      success: false,
      message: "You have already claimed a referral code."
    }, 409);
  }

  const insertResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/referral_rewards`,
    {
      method: "POST",
      headers: dbHeaders(env, {
        Prefer: "return=representation"
      }),
      body: JSON.stringify({
        referrer_id: owner.user_id,
        referred_user_id: customer.id,
        referral_code: owner.referral_code,
        reward_points: 0,
        reward_status: "pending"
      })
    }
  );

  if (!insertResponse.ok) {
    const errorText = await insertResponse.text();
    let databaseError = {};

    try {
      databaseError = JSON.parse(errorText);
    } catch {
      databaseError = { message: errorText };
    }

    const retryResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/referral_rewards?referred_user_id=eq.${encodeURIComponent(customer.id)}&select=id`,
      { headers: dbHeaders(env) }
    );

    if (retryResponse.ok) {
      const retryRows = await retryResponse.json();

      if (retryRows.length) {
        return reply({
          success: false,
          message: "You have already claimed a referral code."
        }, 409);
      }
    }

    if (
      databaseError.code === "23505" ||
      insertResponse.status === 409
    ) {
      return reply({
        success: false,
        message: "You have already claimed a referral code."
      }, 409);
    }

    console.error("Referral claim database error:", {
      status: insertResponse.status,
      code: databaseError.code || null,
      message: databaseError.message || errorText
    });

    return reply({
      success: false,
      message: "We could not save your referral claim. Please try again later."
    }, 500);
  }

  const savedRows = await insertResponse.json();

  if (!Array.isArray(savedRows) || savedRows.length === 0) {
    const confirmResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/referral_rewards?referred_user_id=eq.${encodeURIComponent(customer.id)}&select=id`,
      { headers: dbHeaders(env) }
    );

    const confirmedRows = confirmResponse.ok
      ? await confirmResponse.json()
      : [];

    if (!confirmedRows.length) {
      return reply({
        success: false,
        message: "The referral claim could not be confirmed. Please try again."
      }, 500);
    }
  }

  return reply({
    success: true,
    message: "Referral code accepted. Rewards become eligible after your first qualifying verified purchase."
  });
}

// --------------------------------------------------
// CUSTOMER LOYALTY BALANCE
// --------------------------------------------------

async function getLoyaltyBalance(request, env) {
  const { customer } = await getCustomer(request, env);

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/loyalty_transactions?user_id=eq.${encodeURIComponent(customer.id)}&select=points,description,created_at&order=created_at.desc`,
    { headers: dbHeaders(env) }
  );

  if (!response.ok) {
    throw new Error("Could not load loyalty points.");
  }

  const transactions = await response.json();

  const total = transactions.reduce(
    (sum, item) => sum + Number(item.points || 0),
    0
  );

  return reply({
    success: true,
    points: total,
    transactions
  });
}

// --------------------------------------------------
// SECURE ADMIN SUPPORT EMAIL
// --------------------------------------------------

async function sendSupportReplyEmail(request, env) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error("Email service configuration is incomplete.");
  }

  const { token } = await getCustomer(request, env);

  const adminCheck = await fetch(
    `${SUPABASE_URL}/rest/v1/rpc/is_alamin_admin`,
    {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    }
  );

  if (!adminCheck.ok) {
    console.error("Admin verification error:", await adminCheck.text());
    throw new Error("Could not verify administrator permissions.");
  }

  if (await adminCheck.json() !== true) {
    return reply({
      success: false,
      message: "Administrator access required."
    }, 403);
  }

  const body = await request.json();
  const messageId = String(body.messageId || "").trim();

  if (!/^\d+$/.test(messageId)) {
    return reply({
      success: false,
      message: "A valid support message ID is required."
    }, 400);
  }

  const messageResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_support_messages?id=eq.${encodeURIComponent(messageId)}&select=id,user_id,sender,subject,message`,
    { headers: dbHeaders(env) }
  );

  if (!messageResponse.ok) {
    const databaseError = await messageResponse.text();

    console.error("Support retrieval error:", databaseError);

    return reply({
      success: false,
      message:
        "Supabase could not retrieve the saved support reply. " +
        "HTTP " + messageResponse.status + ".",
      details: databaseError.slice(0, 700)
    }, 500);
  }

  const messages = await messageResponse.json();
  const supportMessage = messages[0];

  if (!supportMessage) {
    return reply({
      success: false,
      message: "The saved administrator reply was not found."
    }, 404);
  }

  if (supportMessage.sender !== "admin") {
    return reply({
      success: false,
      message: "This message is not an administrator reply."
    }, 400);
  }

  if (!supportMessage.user_id || !supportMessage.message) {
    return reply({
      success: false,
      message: "The support reply is missing required information."
    }, 400);
  }

  const customerEmail = await getAccountEmail(
    env,
    supportMessage.user_id
  );

  const safeMessage = escapeHtml(supportMessage.message)
    .replace(/\n/g, "<br>");

  await sendEmail(
    env,
    customerEmail,
    `AL-AMIN LUXE GROUP Support: ${supportMessage.subject || "Reply"}`,
    `
      <div style="font-family:Arial,sans-serif;color:#172b38;max-width:600px;margin:auto">
        <h2>AL-AMIN LUXE GROUP</h2>
        <p>Dear Customer,</p>
        <p>Our support team has replied to your message.</p>
        <div style="background:#f3f6f8;padding:18px;border-radius:8px;line-height:1.7">
          ${safeMessage}
        </div>
        <p>You can continue your conversation in your customer dashboard.</p>
        <p>
          <a href="${new URL("/account.html", request.url).toString()}">
            Open Customer Dashboard
          </a>
        </p>
        <p>Where Excellence Meets Elegance.</p>
      </div>
    `
  );

  return reply({
    success: true,
    message: "Customer support email sent successfully."
  });
}

// --------------------------------------------------
// MAIN WORKER
// --------------------------------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === "/api/health" && method === "GET") {
      return reply({
        success: true,
        message: "AL-AMIN LUXE GROUP server check",
        checks: {
          supabaseUrl: Boolean(SUPABASE_URL),
          anonKey: Boolean(env.SUPABASE_ANON_KEY),
          serviceRoleKey: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
          paystackKey: Boolean(env.PAYSTACK_SECRET_KEY),
          resendKey: Boolean(env.RESEND_API_KEY),
          resendFromEmail: Boolean(env.RESEND_FROM_EMAIL),
          priceAlertSecret: Boolean(env.PRICE_ALERT_CRON_SECRET),
          orderStatusWebhookSecret: Boolean(env.ORDER_STATUS_WEBHOOK_SECRET)
        }
      });
    }

    try {
      if (path === "/api/paystack/initialize" && method === "POST") {
        return await initializePayment(request, env);
      }

      if (path === "/api/paystack/callback" && method === "GET") {
        const reference = url.searchParams.get("reference");

        if (!reference) {
          return Response.redirect(
            new URL("/account.html?payment=failed", request.url),
            303
          );
        }

        const verified = await verifyPayment(reference, env);

        return Response.redirect(
          new URL(
            verified
              ? "/account.html?payment=success"
              : "/account.html?payment=failed",
            request.url
          ),
          303
        );
      }

      if (path === "/api/orders/status-email" && method === "POST") {
        return await sendOrderStatusEmailWebhook(request, env);
      }

      // P3.5: Customer wishlist routes.
      if (path === "/api/wishlist" && method === "GET") {
        return await getWishlist(request, env);
      }

      if (path === "/api/wishlist" && method === "POST") {
        return await updateWishlist(request, env);
      }

      if (path === "/api/wishlist/remove" && method === "POST") {
        return await updateWishlist(request, env, true);
      }

      // P3.6: Customer price-alert routes.
      if (path === "/api/price-alerts" && method === "GET") {
        return await getCustomerPriceAlerts(request, env);
      }

      if (path === "/api/price-alerts" && method === "POST") {
        return await createCustomerPriceAlert(request, env);
      }

      if (path === "/api/price-alerts/remove" && method === "POST") {
        return await removeCustomerPriceAlert(request, env);
      }

      if (path === "/api/price-alerts" && method === "DELETE") {
        return await removeCustomerPriceAlert(request, env);
      }

      // Protected automated price-alert processor.
      if (path === "/api/price-alerts/process" && method === "POST") {
        return await processPriceAlerts(request, env);
      }

      if (path === "/api/support/reply-email" && method === "POST") {
        return await sendSupportReplyEmail(request, env);
      }

      if (path === "/api/referrals/me" && method === "GET") {
        return await getOrCreateReferral(request, env);
      }

      if (path === "/api/referrals/claim" && method === "POST") {
        return await claimReferral(request, env);
      }

      if (path === "/api/loyalty/balance" && method === "GET") {
        return await getLoyaltyBalance(request, env);
      }

    } catch (error) {
      console.error("Worker error:", error);

      return reply({
        success: false,
        message: error.message || "The request could not be completed."
      }, 400);
    }

    if (path.startsWith("/api/")) {
      return reply({
        success: false,
        message: "API endpoint not found."
      }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
