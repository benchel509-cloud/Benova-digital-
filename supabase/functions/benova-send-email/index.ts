
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://benova-digital.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });


function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;",
  })[char]!);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return reply(405, { error: "Method not allowed" });
  }

  try {
    const { reference, guest_secret } = await req.json();

    if (
      typeof reference !== "string" ||
      !/^BVD-[A-F0-9]{12}$/.test(reference) ||
      typeof guest_secret !== "string" ||
      !/^[a-f0-9]{64}$/.test(guest_secret)
    ) {
      return reply(400, { error: "Invalid order credentials" });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const resendKey = Deno.env.get("RESEND_API_KEY");

    if (!supabaseUrl || !serviceKey || !resendKey) {
      return reply(500, { error: "Server configuration missing" });
    }

    const supabase = createClient(supabaseUrl, serviceKey);

    const { data: access, error: accessError } = await supabase.rpc(
      "get_guest_order_bvd",
      {
        p_reference: reference,
        p_guest_secret: guest_secret,
      },
    );

    if (accessError || !access) {
      return reply(403, { error: "Order access denied" });
    }

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("reference, amount_htg, payment_method, order_details")
      .eq("reference", reference)
      .single();

    if (orderError || !order) {
      return reply(404, { error: "Order not found" });
    }

    const details = order.order_details ?? {};
    const customerEmail = String(details.customer_email ?? "").trim();
    const customerName = String(details.customer_name ?? "Kliyan");
    const serviceName = String(details.service_name ?? "Sèvis Benova Digital");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return reply(400, { error: "Customer email is missing or invalid" });
    }

    const safeName = escapeHtml(customerName);
    const safeService = escapeHtml(serviceName);
    const safeReference = escapeHtml(order.reference);
    const safeAmount = escapeHtml(order.amount_htg);
    const safeMethod = escapeHtml(order.payment_method);

    // Download the public logo here and attach its actual bytes.
    // This avoids relying on Resend to fetch the image URL itself.
    const logoResponse = await fetch("https://benova-digital.com/logo-benova-digital.png");
    if (!logoResponse.ok) {
      console.error("Benova logo download failed:", logoResponse.status);
      return reply(502, { error: "Brand logo could not be loaded" });
    }
    const logoContentType = logoResponse.headers.get("content-type") ?? "";
    if (!logoContentType.toLowerCase().includes("image/png")) {
      console.error("Benova logo has unexpected content type:", logoContentType);
      return reply(502, { error: "Brand logo has an invalid image type" });
    }
    const logoBytes = new Uint8Array(await logoResponse.arrayBuffer());
    if (logoBytes.length === 0 || logoBytes.length > 5 * 1024 * 1024) {
      console.error("Benova logo has invalid size:", logoBytes.length);
      return reply(502, { error: "Brand logo has an invalid size" });
    }
    const logoBase64 = bytesToBase64(logoBytes);
    const logoAttachment = {
      filename: "logo-benova-digital.png",
      content: logoBase64,
      content_type: "image/png",
      content_id: "benova-logo",
    };

    const headers = {
      "Authorization": `Bearer ${resendKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `benova-new-order-${reference}`,
    };

    const adminEmail = {
      from: "BENOVA DIGITAL <notifications@mail.benova-digital.com>",
      to: ["benchel509@gmail.com"],
      subject: `Nouvo kòmand Benova Digital: ${reference}`,
      attachments: [logoAttachment],
      html: `
        <div style="text-align:center;margin:0 0 24px;padding:18px 12px;background:#f5f8f6;border-radius:12px;">
          <img src="cid:benova-logo" alt="BENOVA DIGITAL" width="190" style="display:block;width:190px;max-width:80%;height:auto;margin:0 auto;border:0;">
        </div>
        <h2 style="color:#14532d;">Nouvo kòmand resevwa</h2>
        <p><b>Kliyan:</b> ${safeName}</p>
        <p><b>Imèl:</b> ${escapeHtml(customerEmail)}</p>
        <p><b>Sèvis:</b> ${safeService}</p>
        <p><b>Referans:</b> ${safeReference}</p>
        <p><b>Montan:</b> ${safeAmount} HTG</p>
        <p><b>Mwayen peman:</b> ${safeMethod}</p>
      `,
    };

    const customerEmailMessage = {
      from: "BENOVA DIGITAL <notifications@mail.benova-digital.com>",
      to: [customerEmail],
      subject: `Nou resevwa kòmand ou - ${reference}`,
      attachments: [{
        filename: "logo-benova-digital.png",
        path: "https://benova-digital.com/logo-benova-digital.png",
        content_type: "image/png",
        content_id: "benova-logo",
      }],
      html: `
        <div style="text-align:center;margin:0 0 24px;padding:18px 12px;background:#f5f8f6;border-radius:12px;">
          <img src="cid:benova-logo" alt="BENOVA DIGITAL" width="190" style="display:block;width:190px;max-width:80%;height:auto;margin:0 auto;border:0;">
        </div>
        <h2 style="color:#14532d;">Mèsi paske ou chwazi BENOVA DIGITAL!</h2>
        <p>Bonjou ${safeName},</p>
        <p>Nou resevwa kòmand ou avèk siksè.</p>
        <p><b>Sèvis:</b> ${safeService}</p>
        <p><b>Nimewo referans:</b> ${safeReference}</p>
        <p><b>Montan:</b> ${safeAmount} HTG</p>
        <p>N ap voye lòt enfòmasyon ba ou pandan n ap trete kòmand ou.</p>
        <p>BENOVA DIGITAL — Votre Monde Digital</p>
      `,
    };

    const [adminResult, customerResult] = await Promise.all([
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify(adminEmail),
      }),
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          ...headers,
          "Idempotency-Key": `benova-customer-order-${reference}`,
        },
        body: JSON.stringify(customerEmailMessage),
      }),
    ]);

    if (!adminResult.ok || !customerResult.ok) {
      const adminError = !adminResult.ok ? await adminResult.text() : null;
      const customerError = !customerResult.ok ? await customerResult.text() : null;
      console.error("Resend email error:", { adminStatus: adminResult.status, adminError, customerStatus: customerResult.status, customerError });
      return reply(502, { error: "Email sending failed" });
    }

    return reply(200, { success: true, message: "Emails sent" });
  } catch {
    return reply(500, { error: "Unexpected server error" });
  }
});
