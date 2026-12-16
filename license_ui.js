document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('licenseForm');
  const input = document.getElementById('licenseKey');
  const button = document.getElementById('licenseActivate');
  const message = document.getElementById('licenseMessage');

  chrome.runtime.sendMessage({ action: 'GET_LICENSE_STATUS' }, response => {
    if (chrome.runtime.lastError || !response?.success) {
      message.textContent = 'Could not check the license. Try reopening Eclair.';
      return;
    }
    if (response.licensed) {
      document.body.classList.remove('license-locked');
    } else if (response.error === 'License expired.') {
      message.textContent = response.error;
    }
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const key = input.value.trim();
    if (!key) return;
    button.disabled = true;
    message.textContent = 'Checking key...';
    chrome.runtime.sendMessage({ action: 'ACTIVATE_LICENSE', key }, response => {
      button.disabled = false;
      if (chrome.runtime.lastError || !response?.success) {
        message.textContent = response?.error || 'Could not check the key.';
        return;
      }
      window.location.reload();
    });
  });

  chrome.runtime.onMessage.addListener(messageEvent => {
    if (messageEvent.action === 'STATE_UPDATED' && messageEvent.state?.licensed === false) {
      document.body.classList.add('license-locked');
      message.textContent = 'Enter a valid license key to continue.';
    }
  });
});
