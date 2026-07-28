/*
 * support ai embeddable widget
 * a business drops ONE line onto their site:
 *   <script src="https://your-backend.com/widget.js" data-client-id="c_xxxx" defer></script>
 * that injects a floating chat bubble which answers questions from that business's stored content
 *
 * optional attributes: data-title, data-color, data-api (defaults to this script's own origin)
 * everything lives inside a shadow dom so it never clashes with the host site's css
 */
(function () {
  var script = document.currentScript || document.querySelector('script[data-client-id]');
  if (!script) return;

  var clientId = script.getAttribute('data-client-id');
  if (!clientId || clientId === 'SET_ME') {
    console.error('[SupportAI] Missing data-client-id on the widget script tag.');
    return;
  }
  var apiBase = (script.getAttribute('data-api') || new URL(script.src).origin).replace(/\/$/, '');
  var title = script.getAttribute('data-title') || 'Ask us anything';
  var color = script.getAttribute('data-color') || '#2563eb';

  var host = document.createElement('div');
  document.body.appendChild(host);
  var root = host.attachShadow({ mode: 'open' });

  root.innerHTML =
    '<style>' +
    ':host{all:initial}' +
    '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
    '.bubble{position:fixed;bottom:20px;right:20px;width:58px;height:58px;border-radius:50%;' +
      'background:' + color + ';color:#fff;border:0;cursor:pointer;font-size:26px;line-height:58px;' +
      'box-shadow:0 6px 20px rgba(0,0,0,.22);z-index:2147483000;transition:transform .15s}' +
    '.bubble:hover{transform:scale(1.06)}' +
    '.panel{position:fixed;bottom:88px;right:20px;width:360px;max-width:calc(100vw - 40px);height:520px;' +
      'max-height:calc(100vh - 120px);background:#fff;border-radius:16px;overflow:hidden;display:none;' +
      'flex-direction:column;box-shadow:0 12px 40px rgba(0,0,0,.25);z-index:2147483000}' +
    '.panel.open{display:flex}' +
    '.head{background:' + color + ';color:#fff;padding:14px 16px;font-weight:600;font-size:15px;' +
      'display:flex;justify-content:space-between;align-items:center}' +
    '.head .x{cursor:pointer;opacity:.85;font-size:20px;line-height:1}' +
    '.msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;background:#f6f7f9}' +
    '.m{max-width:85%;padding:9px 12px;border-radius:13px;font-size:14px;line-height:1.45;white-space:pre-wrap}' +
    '.ai{align-self:flex-start;background:#fff;border:1px solid #e6e8ec;border-bottom-left-radius:4px;color:#1c1f24}' +
    '.me{align-self:flex-end;background:' + color + ';color:#fff;border-bottom-right-radius:4px}' +
    '.foot{display:flex;gap:8px;padding:12px;border-top:1px solid #e6e8ec;background:#fff}' +
    '.foot input{flex:1;padding:10px 12px;border:1px solid #e6e8ec;border-radius:10px;font-size:14px;outline:none}' +
    '.foot input:focus{border-color:' + color + '}' +
    '.foot button{border:0;background:' + color + ';color:#fff;border-radius:10px;padding:0 16px;cursor:pointer;font-size:14px;font-weight:600}' +
    '.foot button:disabled{opacity:.5;cursor:default}' +
    '</style>' +
    '<button class="bubble" aria-label="Open chat">💬</button>' +
    '<div class="panel" role="dialog">' +
      '<div class="head"><span>' + escapeHtml(title) + '</span><span class="x" aria-label="Close">×</span></div>' +
      '<div class="msgs"></div>' +
      '<form class="foot"><input type="text" placeholder="Type your question…" autocomplete="off"/><button type="submit">Send</button></form>' +
    '</div>';

  var bubble = root.querySelector('.bubble');
  var panel = root.querySelector('.panel');
  var msgs = root.querySelector('.msgs');
  var form = root.querySelector('.foot');
  var input = root.querySelector('input');
  var greeted = false;

  // escape user/business text before it ever touches innerHTML
  function escapeHtml(str) {
    return String(str).replace(/[&<>"]/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char];
    });
  }

  // add one chat bubble (who is 'me' or 'ai') and keep the thread scrolled to the bottom
  function bubbleMsg(text, who) {
    var element = document.createElement('div');
    element.className = 'm ' + who;
    element.textContent = text;
    msgs.appendChild(element);
    msgs.scrollTop = msgs.scrollHeight;
    return element;
  }

  function toggle() {
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) {
      if (!greeted) {
        bubbleMsg('Hi! 👋 Ask me anything and I’ll answer from our website.', 'ai');
        greeted = true;
      }
      input.focus();
    }
  }

  bubble.addEventListener('click', toggle);
  root.querySelector('.x').addEventListener('click', toggle);

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var question = input.value.trim();
    if (!question) return;
    bubbleMsg(question, 'me');
    input.value = '';
    var pending = bubbleMsg('…', 'ai');
    fetch(apiBase + '/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: clientId, question: question }),
    })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
      .then(function (result) {
        pending.textContent = result.ok ? result.data.answer : '⚠ ' + (result.data.error || 'Something went wrong.');
      })
      .catch(function () {
        pending.textContent = '⚠ Could not reach the assistant. Please try again.';
      });
  });
})();
