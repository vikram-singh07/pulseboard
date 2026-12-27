import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhook requests can trigger multiple times and after an app has already been uninstalled.
  // If this webhook already ran, the session may have been deleted previously.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }
  // Remove everything we stored for the shop: we keep no data after uninstall.
  // Deleting accounts cascades to their metrics and sync history.
  await db.dashboardLayout.deleteMany({ where: { shop } });
  await db.connection.deleteMany({ where: { shop } });
  await db.connectedAccount.deleteMany({ where: { shop } });
  await db.oAuthState.deleteMany({ where: { shop } });

  return new Response();
};
