# Feedback forms

A feedback form on your website can post straight into a Tail project. Each submission becomes a `feedback` issue in Triage, ready to accept or cancel. If the project syncs with GitHub or GitLab and creates issues there, accepted feedback reaches your repository too, and a [Slack](../integrations/slack.md) or [Discord](../integrations/discord.md) channel can announce it with the link.

## 1. Create an intake key

In the project, open **Settings → Intake keys** (owner or maintainer) and fill in:

- **Name**: what the key is for, like `Marketing site feedback`.
- **Allowed origins**: one per line, the sites whose pages may post with this key, like `https://www.example.com`. Browsers on other sites are refused. Use `http://localhost:8080` or similar while testing.
- **Default labels**: labels every submission gets, if the project has labels.

**Create key** shows the public key, `tail_pk_...`. It isn't a secret: it can only file feedback into this one project. **Revoke** stops a key from working, for example after replacing it.

## 2. Post to Tail from your page

Send a JSON `POST` to `/api/v1/intake` with the key:

```js
await fetch('https://tail.example.com/api/v1/intake', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Tail-Intake-Key': 'tail_pk_...' },
  body: JSON.stringify({
    title: 'Checkout is broken',
    body: 'The pay button does nothing.',
    email: 'ada@example.com',
    meta: { page: location.pathname },
  }),
});
```

`title` and `body` are required. `email` is optional and is shown only to people who can triage; it never appears in emails or logs. `meta` holds up to 20 short fields, such as the page or app version, shown as a table under the description. Slack and Discord notifications and alert emails show the first four as fields, in the order you send them, so put the page first. Because meta travels that far, leave personal data such as email addresses out of it; send the reporter's address as `email`. Tail answers `201` and doesn't reveal the issue key.

A complete form with no dependencies is in [`examples/feedback-form`](https://github.com/Harville-Labs/Tail/tree/main/examples/feedback-form). Copy it into your site and set its `data-tail-url` and `data-tail-key`.

## Limits

Each visitor's address may submit 10 times a minute and each key 60 times a minute; past that Tail answers `429` with `Retry-After`. Bodies are capped at 16 KiB. If Tail runs behind a reverse proxy, set `TAIL_TRUSTED_PROXY_HEADER` so the limit counts visitors, not the proxy.

The full field list, error codes, and CORS rules are in the [API reference](../api.md#intake).
