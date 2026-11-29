import webpush from "npm:web-push@3.6.7";

type PushSubscriptionRow = {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
};

const pageSize = 500;
const batchSize = 50;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const cronSecret = Deno.env.get("WALK_REMINDER_CRON_SECRET");
  const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const vapidSubject = Deno.env.get("VAPID_SUBJECT");
  if (!supabaseUrl || !serviceRoleKey || !cronSecret ||
      !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    console.error("Push reminder function secrets are incomplete.");
    return jsonResponse({ error: "Push reminder service is not configured." }, 503);
  }
  if (request.headers.get("x-cron-secret") !== cronSecret) {
    return jsonResponse({ error: "Unauthorized." }, 401);
  }

  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const baseUrl = supabaseUrl.replace(/\/+$/, "");
    const headers = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`
    };
    let lastId = 0;
    let sent = 0;
    let expired = 0;
    let failed = 0;

    while (true) {
      const query = new URLSearchParams({
        select: "id,endpoint,p256dh,auth",
        order: "id.asc",
        limit: String(pageSize),
        id: `gt.${lastId}`
      });
      const response = await fetch(`${baseUrl}/rest/v1/push_subscriptions?${query}`, { headers });
      if (!response.ok) {
        console.error("Could not load push subscriptions.", response.status);
        return jsonResponse({ error: "Could not load push subscriptions." }, 502);
      }
      const subscriptions = await response.json() as PushSubscriptionRow[];
      if (!Array.isArray(subscriptions)) {
        return jsonResponse({ error: "Unexpected push subscription response." }, 502);
      }
      if (subscriptions.length === 0) break;

      for (let start = 0; start < subscriptions.length; start += batchSize) {
        const batch = subscriptions.slice(start, start + batchSize);
        const results = await Promise.allSettled(batch.map(async (row) => {
          try {
            await webpush.sendNotification({
              endpoint: row.endpoint,
              keys: { p256dh: row.p256dh, auth: row.auth }
            }, JSON.stringify({
              title: "നമ്മുടെ നടത്തം 30 മിനിറ്റിനകം!",
              body: "ഇന്ന് രാത്രി 9:15-ന് നടത്തം തുടങ്ങും. തയ്യാറാകൂ; ആരോഗ്യത്തോടെ നടക്കാം!",
              url: "/"
            }));
            sent += 1;
          } catch (error) {
            const statusCode = typeof error === "object" && error !== null && "statusCode" in error
              ? Number(error.statusCode)
              : 0;
            if (statusCode === 404 || statusCode === 410) {
              const deleteQuery = new URLSearchParams({ id: `eq.${row.id}` });
              const deleteResponse = await fetch(
                `${baseUrl}/rest/v1/push_subscriptions?${deleteQuery}`,
                { method: "DELETE", headers: { ...headers, Prefer: "return=minimal" } }
              );
              if (!deleteResponse.ok) throw new Error(`Could not remove expired subscription (${deleteResponse.status}).`);
              expired += 1;
              return;
            }
            throw error;
          }
        }));

        for (const result of results) {
          if (result.status === "rejected") {
            failed += 1;
            console.error("Could not send a walk reminder.", result.reason);
          }
        }
      }

      if (subscriptions.length < pageSize) break;
      lastId = subscriptions[subscriptions.length - 1].id;
    }

    if (failed > 0) {
      return jsonResponse({ error: "Some push reminders could not be delivered.", sent, expired, failed }, 502);
    }
    return jsonResponse({ sent, expired, failed });
  } catch (error) {
    console.error("Walk reminder delivery failed.", error);
    return jsonResponse({ error: "Walk reminder delivery failed." }, 500);
  }
});
