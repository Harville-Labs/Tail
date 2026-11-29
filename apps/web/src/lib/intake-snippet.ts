/** The HTML a site owner pastes into a page to post feedback to an intake key. */
export function intakeSnippet(origin: string, publicKey: string): string {
  const endpoint = `${origin.replace(/\/$/, '')}/api/v1/intake`;
  return `<form id="tail-feedback">
  <input name="title" placeholder="What went wrong?" required maxlength="256">
  <textarea name="body" placeholder="Details" required></textarea>
  <input name="email" type="email" placeholder="Email (optional)">
  <button type="submit">Send feedback</button>
</form>
<script>
  document.getElementById('tail-feedback').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const response = await fetch('${endpoint}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: '${publicKey}',
        title: form.get('title'),
        body: form.get('body'),
        email: form.get('email') || undefined,
        meta: { page: location.href },
      }),
    });
    event.target.replaceChildren(response.ok ? 'Thanks, we got it.' : 'Sending failed. Try again later.');
  });
</script>`;
}
