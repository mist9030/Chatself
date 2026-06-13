/**
 * haptic — trigger device vibration if supported
 * patterns: 'light' | 'medium' | 'heavy' | 'success' | 'error'
 */
export function haptic(pattern = "light") {
  if (!navigator.vibrate) return;
  switch (pattern) {
    case "light":   navigator.vibrate(10);       break;
    case "medium":  navigator.vibrate(20);       break;
    case "heavy":   navigator.vibrate(40);       break;
    case "success": navigator.vibrate([10,50,10]); break;
    case "error":   navigator.vibrate([30,20,30]); break;
    default:        navigator.vibrate(10);
  }
}
