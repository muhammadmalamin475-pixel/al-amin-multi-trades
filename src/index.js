
// AL-AMIN LUXE GROUP - Secure backend with customer support email

const SUPABASE_URL = "https://femycverzmrofyxaipgm.supabase.co";

function reply(data, status = 200) {
  return Response.json(data, { status });
}

function dbHeaders(env) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json"
  };
}

async function getCustomer(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();

  if (!token) throw new Error("No customer login token was received.");
  if (!env.SUPABASE_ANON_KEY) {
    throw new Error("SUPABASE_ANON_KEY is missing in Cloudflare.");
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
    throw new Error("This product has no valid fixed price. Please contact us.");
  }

  const amount = Number(cleaned);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("This product does not have a valid payment price.");
  }

  return amount;
}

// PAYSTACK INITIALIZATION

async function initializePayment(request, env) {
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
    const details = await listingResponse.text();
    console.error("Product availability error:", details);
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
      message: "Online payment is not available for this category. Please contact us."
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
      headers: {
        ...dbHeaders(env),
        Prefer: "return=representation"
      },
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
    throw new Error("Could not create your order. Please try again.");
  }

  const orders = await orderResponse.json();
  const order = orders[0];

  if (!order) throw new Error("The order could not be saved.");

  const reference =
    "ALAMIN_" + crypto.randomUUID().replace(/-/g, "");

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
      payment.message || "Paystack could not start the payment."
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
    throw new Error(
      "Payment was initialized, but the order reference could not be saved. Contact support before trying again."
    );
  }

  return reply({
    success: true,
    authorization_url: payment.data.authorization_url,
    order_number: orderNumber
  });
}

// PAYSTACK VERIFICATION

async function verifyPayment(reference, env) {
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
    `${SUPABASE_URL}/rest/v1/customer_orders?payment_reference=eq.${encodeURIComponent(reference)}&select=id,total_amount,payment_status`,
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

  if (order.payment_status !== "paid") {
    const updateResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/customer_orders?id=eq.${encodeURIComponent(order.id)}`,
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
      throw new Error("Could not update the verified payment.");
    }
  }

  return true;
}

// SECURE ADMIN SUPPORT EMAIL

async function sendSupportReplyEmail(request, env) {
  if (!env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is missing in Cloudflare.");
  }

  if (!env.RESEND_FROM_EMAIL) {
    throw new Error("RESEND_FROM_EMAIL is missing in Cloudflare.");
  }

  const { customer, token } = await getCustomer(request, env);

  // Confirm that the logged-in user is an administrator.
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
    throw new Error("Could not verify administrator permissions.");
  }

  const isAdmin = await adminCheck.json();

  if (isAdmin !== true) {
    return reply({
      success: false,
      message: "Administrator access required."
    }, 403);
  }

  const body = await request.json();
  const messageId = String(body.messageId || "").trim();

  if (!messageId || !/^\d+$/.test(messageId)) {
    return reply({
      success: false,
      message: "A valid support message ID is required."
    }, 400);
  }

  // Retrieve the saved admin reply from Supabase.
  const messageResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/customer_support_messages?id=eq.${encodeURIComponent(messageId)}&select=id,user_id,sender,subject,message,ticket_id`,
    { headers: dbHeaders(env) }
  );

  if (!messageResponse.ok) {
    throw new Error("Could not retrieve the support reply.");
  }

  const messages = await messageResponse.json();
  const supportMessage = messages[0];

  if (!supportMessage || supportMessage.sender !== "admin") {
    return reply({
      success: false,
      message: "The specified message is not an administrator reply."
    }, 400);
  }

  // Retrieve the customer's email using the Supabase Admin API.
  const customerResponse = await fetch(
    `${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(supportMessage.user_id)}`,
    {
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
      }
    }
  );

  if (!customerResponse.ok) {
    throw new Error("Could not retrieve the customer's email address.");
  }

  const customerAccount = await customerResponse.json();
  const customerEmail = customerAccount.email;

  if (!customerEmail) {
    throw new Error("This customer has no email address.");
  }

  const subject = supportMessage.subject || "Customer Support Reply";
  const safeMessage = String(supportMessage.message || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")
    .replace(/\n/g, "<br>");

  const emailResponse = await fetch(
    "https://api.resend.com/emails",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: [customerEmail],
        subject: `AL-AMIN LUXE GROUP Support: ${subject}`,
        html: `
          <div style="font-family:Arial,sans-serif;color:#172b38;max-width:600px;margin:auto">
            <h2>AL-AMIN LUXE GROUP</h2>
            <p>Dear Customer,</p>
            <p>Our support team has replied to your message.</p>
            <div style="background:#f3f6f8;padding:18px;border-radius:8px;line-height:1.7">
              ${safeMessage}
            </div>
            <p>You can continue your conversation in your customer dashboard.</p>
            <p><a href="${new URL("/account.html", request.url).toString()}">Open Customer Dashboard</a></p>
            <p>Where Excellence Meets Elegance.</p>
          </div>
        `
      })
    }
  );

  const emailResult = await emailResponse.json();

  if (!emailResponse.ok) {
    console.error("Resend email error:", emailResult);
    throw new Error(
      emailResult.message || "Resend could not send the email."
    );
  }

  return reply({
    success: true,
    message: "Customer support email sent successfully."
  });
}

// MAIN WORKER

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return reply({
        success: true,
        message: "AL-AMIN LUXE GROUP server check",
        checks: {
          supabaseUrl: Boolean(SUPABASE_URL),
          anonKey: Boolean(env.SUPABASE_ANON_KEY),
          serviceRoleKey: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
          paystackKey: Boolean(env.PAYSTACK_SECRET_KEY),
          resendKey: Boolean(env.RESEND_API_KEY),
          resendFromEmail: Boolean(env.RESEND_FROM_EMAIL)
        }
      });
    }

    if (
      url.pathname === "/api/paystack/initialize" &&
      request.method === "POST"
    ) {
      try {
        return await initializePayment(request, env);
      } catch (error) {
        console.error("Payment initialization error:", error);

        return reply({
          success: false,
          message: error.message || "Payment initialization failed."
        }, 400);
      }
    }

    if (
      url.pathname === "/api/paystack/callback" &&
      request.method === "GET"
    ) {
      const reference = url.searchParams.get("reference");

      if (!reference) {
        return Response.redirect(
          new URL("/account.html?payment=failed", request.url),
          303
        );
      }

      try {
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
      } catch (error) {
        console.error("Payment verification error:", error);

        return Response.redirect(
          new URL("/account.html?payment=failed", request.url),
          303
        );
      }
    }

    if (
      url.pathname === "/api/support/reply-email" &&
      request.method === "POST"
    ) {
      try {
        return await sendSupportReplyEmail(request, env);
      } catch (error) {
        console.error("Support email error:", error);

        return reply({
          success: false,
          message: error.message || "Could not send support email."
        }, 400);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      return reply({
        success: false,
        message: "API endpoint not found."
      }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
