import type { LoaderFunctionArgs } from "react-router";
import { redirect, Form, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Pulseboard</h1>
        <p className={styles.text}>
          Shopify, Meta Ads, Google Ads and GA4 in one marketing dashboard.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>One Overview</strong>. Pick widgets from the library, then drag and resize them. Your layout is remembered on phone, tablet and desktop.
          </li>
          <li>
            <strong>Blended numbers</strong>. See total ad spend and blended ROAS (Shopify revenue ÷ ad spend) next to what each platform reports.
          </li>
          <li>
            <strong><a href="/demo">Try the demo</a></strong>. The full dashboard running on sample data.
          </li>
        </ul>
      </div>
    </div>
  );
}
