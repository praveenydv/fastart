import { Alert, Platform } from "react-native";

let activeToastEl: HTMLElement | null = null;
let activeToastTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Cross-platform alert notification:
 * - Native (iOS / Android): delegates to native Alert.alert
 * - Web / Mobile Browser: renders a clean top-center dismissible toast banner
 *   (react-native-web Alert.alert is a silent no-op by default).
 */
export function showAlert(title: string, message?: string): void {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    Alert.alert(title, message);
    return;
  }

  try {
    if (activeToastTimer) {
      clearTimeout(activeToastTimer);
      activeToastTimer = null;
    }
    if (activeToastEl && activeToastEl.parentNode) {
      activeToastEl.parentNode.removeChild(activeToastEl);
      activeToastEl = null;
    }

    const container = document.createElement("div");
    container.setAttribute("role", "status");
    container.setAttribute("aria-live", "polite");
    Object.assign(container.style, {
      position: "fixed",
      top: "calc(env(safe-area-inset-top, 0px) + 14px)",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      maxWidth: "min(92vw, 380px)",
      backgroundColor: "rgba(24, 24, 27, 0.96)",
      color: "#F4F4F5",
      border: "1px solid rgba(255, 255, 255, 0.14)",
      borderRadius: "10px",
      padding: "10px 14px",
      boxShadow: "0 8px 28px rgba(0, 0, 0, 0.5)",
      fontFamily:
        "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
      fontSize: "13px",
      lineHeight: "1.35",
      cursor: "pointer",
      backdropFilter: "blur(10px)",
    });

    const titleEl = document.createElement("div");
    titleEl.textContent = title;
    titleEl.style.fontWeight = "600";
    titleEl.style.color = "#FFFFFF";
    container.appendChild(titleEl);

    if (message) {
      const msgEl = document.createElement("div");
      msgEl.textContent = message;
      msgEl.style.color = "#A1A1AA";
      msgEl.style.fontSize = "12px";
      msgEl.style.marginTop = "2px";
      container.appendChild(msgEl);
    }

    const dismiss = () => {
      if (activeToastTimer) {
        clearTimeout(activeToastTimer);
        activeToastTimer = null;
      }
      if (container.parentNode) {
        container.parentNode.removeChild(container);
      }
      if (activeToastEl === container) {
        activeToastEl = null;
      }
    };

    container.onclick = dismiss;
    document.body.appendChild(container);
    activeToastEl = container;
    activeToastTimer = setTimeout(dismiss, 3600);
  } catch {
    // Fallback gracefully in restricted DOM contexts
  }
}
