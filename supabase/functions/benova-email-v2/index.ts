
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;

const FROM = "BENOVA DIGITAL <notifications@mail.benova-digital.com>";
const ADMIN_EMAIL = "benchel509@gmail.com";
const LOGO_URL = "https://benova-digital.com/logo-benova-digital.png";

const cors = {
  "Access-Control-Allow-Origin": "https://benova-digital.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function esc(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
  );
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function emailContent(type: string, order: any, reason?: string) {
  const d = order.order_details ?? {};
  const ref = esc(order.reference);
  const service = esc(
    d.service_name || d.service || d.product_name || "Sèvis dijital"
  );
  const amount = `${esc(order.amount_htg ?? "—")} HTG`;

  const titles: Record<string, string> = {
    order_submitted: "Nou resevwa kòmand BENOVA DIGITAL ou",
    proof_received: "Nou resevwa prèv peman ou",
    payment_confirmed: "Peman ou konfime",
    proof_rejected: "Prèv peman ou bezwen koreksyon",
    service_completed: "Sèvis BENOVA DIGITAL ou fini",
  };

  const messages: Record<string, string> = {
    order_submitted: `Nou resevwa kòmand ou pou ${service}. Montan an: ${amount}. N ap verifye prèv peman ou.`,
    proof_received: `Nou resevwa prèv peman pou kòmand ${ref}. Ekip nou an ap verifye li.`,
    payment_confirmed: `Peman pou kòmand ${ref} konfime. Mèsi paske ou chwazi BENOVA DIGITAL.`,
    proof_rejected: `Prèv peman pou kòmand ${ref} pa valide. Rezon: ${esc(reason || "Tanpri kontakte sipò.")} Ou kapab voye yon lòt prèv peman.`,
    service_completed: `Sèvis pou kòmand ${ref} fini. Mèsi paske ou fè BENOVA DIGITAL konfyans.`,
  };

  const title = titles[type] || "Mizajou BENOVA DIGITAL";
  const message = messages[type] || `Gen yon mizajou sou kòmand ${ref}.`;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#222;background:#ffffff;padding:24px;border:1px solid #eeeeee;border-radius:12px">

      <div style="text-align:center;padding:10px 0 22px">
        <img
          src="${LOGO_URL}"
          alt="BENOVA DIGITAL"
          width="180"
          style="display:block;width:180px;max-width:100%;height:auto;margin:0 auto;border:0"
        />
      </div>

      <div style="border-top:3px solid #7027a8;padding-top:20px">
        <h2 style="color:#7027a8;text-align:center;margin:0 0 20px">
          ${esc(title)}
        </h2>

        <p style="font-size:15px;line-height:1.7">
          ${message}
        </p>

        <div style="background:#f7f4fa;padding:16px;border-radius:8px;margin:20px 0">
          <p><b>Referans:</b> ${ref}</p>
          <p><b>Sèvis:</b> ${service}</p>
          <p><b>Montan:</b> ${amount}</p>
        </div>

        <p style="font-size:14px;color:#666;text-align:center">
          Mèsi paske ou fè BENOVA DIGITAL konfyans.
        </p>

        <p style="text-align:center;color:#7027a8;font-weight:bold">
          Votre Monde Digital
        </p>
      </div>
    </div>
  `;

  return {
    subject: title,
    html,
    text: `${title}\n${message}\nReferans: ${ref}\nSèvis: ${service}\nMontan: ${amount}\nVotre Monde Digital`,
  };
}

async function sendOne(to: string, type: string, order: any, reason?: string) {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return;

  const mail = emailContent(type, order, reason);
  const idempotency = `${type}-${order.reference}-${to}`
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .slice(0, 200);

  const sent = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotency,
    },
    body: JSON.stringify({
      from: FROM,
      to: [to],
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    }),
  });

  const result = await sent.json().catch(() => ({}));

  if (!sent.ok) {
    throw new Error(result?.message || `Resend error ${sent.status}`);
  }
}

async function getOrderByReference(reference: string) {
  const { data, error } = await db
    .from("orders")
    .select("id,reference,customer_id,amount_usd,amount_htg,payment_method,status,order_details")
    .eq("reference", reference)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Kòmand lan pa jwenn.");

  return data;
}

async function guestAuthorized(reference: string, secret: string) {
  if (!/^BVD-[A-F0-9]{12}$/.test(reference) || !/^[a-f0-9]{64}$/.test(secret)) {
    throw new Error("Referans oswa kòd sekrè pa valab.");
  }

  const { data, error } = await db.rpc("get_guest_order_bvd", {
    p_reference: reference,
    p_guest_secret: secret,
  });

  if (error || !data || (Array.isArray(data) && data.length === 0)) {
    throw new Error("Aksè kòmand lan refize.");
  }

  return await getOrderByReference(reference);
}

async function ownerAuthorized(req: Request) {
  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");

  if (!token || token === auth) {
    throw new Error("Sesyon administratè a pa valab.");
  }

  const { data, error } = await db.auth.getUser(token);

  if (error || !data.user) {
    throw new Error("Sesyon administratè a ekspire.");
  }

  const { data: role, error: roleError } = await db
    .from("user_roles")
    .select("role")
    .eq("user_id", data.user.id)
    .maybeSingle();

  if (roleError || role?.role !== "owner") {
    throw new Error("Aksè rezève pou administratè owner la.");
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: cors });
  }

  if (req.method !== "POST") {
    return response({ success: false, error: "Method not allowed" }, 405);
  }

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !RESEND_API_KEY) {
    return response({
      success: false,
      error: "Konfigirasyon imèl la pa konplè.",
    }, 500);
  }

  try {
    const body = await req.json();
    const type = String(body.event_type || "order_submitted");

    const allowed = [
      "order_submitted",
      "proof_received",
      "payment_confirmed",
      "proof_rejected",
      "service_completed",
    ];

    if (!allowed.includes(type)) {
      return response({
        success: false,
        error: "Kalite notifikasyon sa a pa rekonèt.",
      }, 400);
    }

    let order: any;

    if (type === "order_submitted" || type === "proof_received") {
      order = await guestAuthorized(
        String(body.reference || ""),
        String(body.guest_secret || "")
      );
    } else {
      await ownerAuthorized(req);
      order = await getOrderByReference(String(body.reference || ""));
    }

    const details = order.order_details ?? {};

    let customerEmail = String(
      details.customer_email || details.email || details.client_email || ""
    ).trim();

    if (!customerEmail && order.customer_id) {
      const { data } = await db.auth.admin.getUserById(order.customer_id);
      customerEmail = data.user?.email || "";
    }

    if (!customerEmail) {
      throw new Error("Pa gen imèl kliyan an nan kòmand sa a.");
    }

    const reason = String(body.rejection_reason || "").trim();

    await sendOne(ADMIN_EMAIL, type, order, reason);
    await sendOne(customerEmail, type, order, reason);

    return response({
      success: true,
      event_type: type,
      reference: order.reference,
    });
  } catch (error) {
    console.error("BENOVA email event error:", String(error));

    return response({
      success: false,
      error: String(error instanceof Error ? error.message : error),
    }, 400);
  }
});
