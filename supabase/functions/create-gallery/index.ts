import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const makeGalleryCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = crypto.getRandomValues(new Uint8Array(10));
  const code = Array.from(values, (value) => alphabet[value % alphabet.length]).join("");
  return `EC-${code.slice(0, 5)}-${code.slice(5)}`;
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!supabaseUrl || !serviceRoleKey || !token) {
    return jsonResponse({ error: "Gallery administration is not configured." }, 503);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: ownerData, error: ownerError } = await adminClient.auth.getUser(token);
  if (ownerError || ownerData.user?.app_metadata?.role !== "admin") {
    return jsonResponse({ error: "Studio owner access is required." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }
  const clientName = typeof body.clientName === "string" ? body.clientName.trim() : "";
  const eventTitle = typeof body.eventTitle === "string" ? body.eventTitle.trim() : "";
  const eventDate = typeof body.eventDate === "string" ? body.eventDate : "";
  const expiresAt = typeof body.expiresAt === "string" && body.expiresAt ? body.expiresAt : null;
  const password = typeof body.password === "string" ? body.password : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";

  if (
    clientName.length < 2 || clientName.length > 120
    || eventTitle.length < 2 || eventTitle.length > 120
    || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)
    || (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt))
    || password.length < 10 || password.length > 128
    || (phone && !/^\+[1-9]\d{7,14}$/.test(phone))
  ) {
    return jsonResponse({ error: "Check the gallery details and password, then try again." }, 400);
  }

  const code = makeGalleryCode();
  const syntheticEmail = `gallery-${crypto.randomUUID()}@gallery.elacapture.com`;
  const { data: createdAuth, error: createAuthError } = await adminClient.auth.admin.createUser({
    email: syntheticEmail,
    email_confirm: true,
    password,
    app_metadata: { role: "gallery-client" },
  });
  if (createAuthError || !createdAuth.user) {
    return jsonResponse({ error: "Could not create the gallery account." }, 500);
  }

  const { data: gallery, error: galleryError } = await adminClient
    .from("galleries")
    .insert({
      auth_user_id: createdAuth.user.id,
      client_name: clientName,
      event_title: eventTitle,
      event_date: eventDate,
      expires_at: expiresAt,
      created_by: ownerData.user.id,
    })
    .select("id")
    .single();

  if (galleryError || !gallery) {
    await adminClient.auth.admin.deleteUser(createdAuth.user.id);
    return jsonResponse({ error: "Could not save the gallery details." }, 500);
  }

  const phoneHash = phone ? await sha256(`phone:${phone}`) : null;
  const { error: credentialError } = await adminClient.from("gallery_credentials").insert({
    gallery_id: gallery.id,
    access_code_hash: await sha256(`code:${code.replace(/[^A-Z0-9]/g, "")}`),
    phone_hash: phoneHash,
  });
  if (credentialError) {
    await adminClient.from("galleries").delete().eq("id", gallery.id);
    await adminClient.auth.admin.deleteUser(createdAuth.user.id);
    return jsonResponse({
      error: phoneHash
        ? "Could not save the gallery credentials. Check that the phone number is not already in use."
        : "Could not save the gallery credentials.",
    }, 500);
  }

  return jsonResponse({ galleryId: gallery.id, galleryCode: code });
});
