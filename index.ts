
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://benova-digital.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ADMIN_EMAIL = "benchel509@gmail.com";
const FROM_EMAIL = "BENOVA DIGITAL <notifications@mail.benova-digital.com>";

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;",
  })[c]!);
}

async function sendEmail(
  apiKey: string,
  to: string,
  subject: string,
  html: string,
  idempotencyKey: string,
) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to: [to],
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const details = await response.text();
    console.error("Resend error:", response.status, details);
    throw new Error("Email provider error");
  }

  return await response.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return reply({ error: "Method not allowed" }, 405);
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const RESEND_KEY = Deno.env.get("RESEND_API_KEY");

    if (!SUPABASE_URL || !SERVICE_KEY || !RESEND_KEY) {
      return reply({ error: "Server configuration incomplete" }, 500);
    }

    const body = await req.json();
    const reference = String(body.reference ?? "").trim().toUpperCase();
    const guestSecret = String(body.guest_secret ?? "").trim();

    if (
      !/^BVD-[A-F0-9]{12}$/.test(reference) ||
      !/^[a-f0-9]{64}$/.test(guestSecret)
    ) {
      return reply({ error: "Invalid order credentials" }, 400);
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Verify the order reference and guest secret.
    const { data: verified, error: verifyError } = await supabase.rpc(
      "get_guest_order_bvd",
      {
        p_reference: reference,
        p_guest_secret: guestSecret,
      },
    );

    if (verifyError || !verified || !verified.length) {
      return reply({ error: "Order not found" }, 403);
    }

    // Retrieve order details only after credential verification.
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("reference, amount_htg, payment_method, order_details")
      .eq("reference", reference)
      .single();

    if (orderError || !order) {
      return reply({ error: "Order details unavailable" }, 404);
    }

    const details = order.order_details ?? {};
    const customerName = String(details.customer_name ?? "Kliyan");
    const customerEmail = String(details.customer_email ?? "").trim();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return reply({ error: "Customer email is invalid" }, 400);
    }

    const safeName = escapeHtml(customerName);
    const safeReference = escapeHtml(order.reference);
    const safeAmount = escapeHtml(order.amount_htg);
    const safeMethod = escapeHtml(order.payment_method);

    const customerHtml = `
      <div style="font-family:Arial,sans-serif;line-height:1.6">
        <h2>BENOVA DIGITAL</h2>
        <p>Bonjou ${safeName},</p>
        <p>Nou resevwa kòmand ou avèk siksè.</p>
        <p><strong>Referans:</strong> ${safeReference}</p>
        <p><strong>Montan:</strong> ${safeAmount} HTG</p>
        <p><strong>Mwayen peman:</strong> ${safeMethod}</p>
        <p>Nou pral verifye prèv peman ou. Konsève nimewo referans ou.</p>
        <p>Mèsi paske ou chwazi BENOVA DIGITAL.</p>
      </div>`;

    const adminHtml = `
      <div style="font-family:Arial,sans-serif;line-height:1.6">
        <h2>Nouvo kòmand BENOVA DIGITAL</h2>
        <p><strong>Kliyan:</strong> ${safeName}</p>
        <p><strong>Imèl:</strong> ${escapeHtml(customerEmail)}</p>
        <p><strong>Telefòn:</strong> ${escapeHtml(details.customer_phone)}</p>
        <p><strong>Sèvis:</strong> ${escapeHtml(details.service_name)}</p>
        <p><strong>Referans:</strong> ${safeReference}</p>
        <p><strong>Montan:</strong> ${safeAmount} HTG</p>
        <p><strong>Peman:</strong> ${safeMethod}</p>
        <p>Tanpri antre nan espas administratè a pou swiv kòmand lan.</p>
      </div>`;

    await sendEmail(
      RESEND_KEY,
      ADMIN_EMAIL,
      `Nouvo kòmand: ${reference}`,
      adminHtml,
      `bvd-admin-order-${reference}`,
    );

    await sendEmail(
      RESEND_KEY,
      customerEmail,
      `Konfimasyon kòmand ${reference} - BENOVA DIGITAL`,
      customerHtml,
      `bvd-customer-order-${reference}`,
    );

    return reply({ success: true, message: "Order emails sent" });
  } catch (error) {
    console.error("benova-send-email:", error);
    return reply({ error: "Unable to send order emails" }, 500);
  }
});
