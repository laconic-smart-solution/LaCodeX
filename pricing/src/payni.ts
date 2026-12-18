const DONE = 'payni-checkout-done'

export function openPayniCheckoutWindow(url: string): Window | null {
  const w = 520
  const h = 720
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2))
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2))
  return window.open(
    url,
    'payni_checkout',
    `popup=yes,width=${w},height=${h},left=${left},top=${top},scrollbars=yes,resizable=yes`,
  )
}

export function notifyCheckoutOpener(reference: string) {
  if (!window.opener) return
  window.opener.postMessage({ type: DONE, reference }, window.location.origin)
  window.close()
}

export function watchPayniPopup(popup: Window | null, onDone: () => void) {
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return
    const data = event.data as { type?: string }
    if (data?.type === DONE) onDone()
  }
  window.addEventListener('message', onMessage)
  const timer = window.setInterval(() => {
    if (popup?.closed) onDone()
  }, 500)
  return () => {
    window.removeEventListener('message', onMessage)
    window.clearInterval(timer)
  }
}
