import {
  AudioInputSource,
  CreateStartUpPageContainer,
  OsEventTypeList,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk';

export type GlassesInputAction = 'tap' | 'double_tap' | 'swipe_up' | 'swipe_down' | 'exit';

export interface EvenGlassesConnection {
  connected: boolean;
  renderText(content: string): Promise<void>;
  setMicrophone(enabled: boolean): Promise<boolean>;
  shutdown(): Promise<void>;
  dispose(): void;
}

// Official Even Hub SDK protobuf rule:
// CLICK_EVENT is 0 and omitted on the wire. Resolve default strictly inside the envelope check.
function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null;
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT;
}

function hasEvenHostWebView(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window as unknown as {
    flutter_inappwebview?: { callHandler?: unknown };
  };
  return typeof host.flutter_inappwebview?.callHandler === 'function';
}

export async function connectEvenGlasses(callbacks: {
  onAction: (action: GlassesInputAction) => void;
  onAudioPcm: (pcm: Uint8Array) => void;
}): Promise<EvenGlassesConnection> {
  // Outside the Even Hub WebView or simulator, stay cleanly in companion mode without host warnings
  if (!hasEvenHostWebView()) {
    return {
      connected: false,
      async renderText() {},
      async setMicrophone() {
        return false;
      },
      async shutdown() {},
      dispose() {},
    };
  }

  const bridge = await waitForBridgeWithTimeout(1500);

  if (!bridge) {
    return {
      connected: false,
      async renderText() {},
      async setMicrophone() {
        return false;
      },
      async shutdown() {},
      dispose() {},
    };
  }

  const mainContainer = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 288,
    borderWidth: 0,
    borderColor: 5,
    paddingLength: 4,
    containerID: 1,
    containerName: 'main',
    content: 'Second Chair\n\nTap to start',
    isEventCapture: 1,
  });

  const created = await bridge.createStartUpPageContainer(
    new CreateStartUpPageContainer({
      containerTotalNum: 1,
      textObject: [mainContainer],
    }),
  );

  if (created !== 0) {
    return {
      connected: false,
      async renderText() {},
      async setMicrophone() {
        return false;
      },
      async shutdown() {},
      dispose() {},
    };
  }

  // Serialize and debounce BLE display writes (~120ms) so fast interactions never collide
  let lastRendered = '';
  let pendingContent = '';
  let timer: number | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const flushRender = () => {
    timer = null;
    const next = pendingContent;
    if (next === lastRendered) return;
    lastRendered = next;
    queue = queue
      .then(() =>
        bridge.textContainerUpgrade(
          new TextContainerUpgrade({
            containerID: 1,
            containerName: 'main',
            content: next,
          }),
        ),
      )
      .catch(() => undefined);
  };

  const unsubscribe = bridge.onEvenHubEvent((event) => {
    const pcm = event.audioEvent?.audioPcm;
    if (pcm && pcm.byteLength > 0) {
      callbacks.onAudioPcm(pcm);
    }

    const sysType = eventTypeOf(event.sysEvent);
    const textType = eventTypeOf(event.textEvent);

    // Match explicit non-zero IDs BEFORE CLICK_EVENT (0)
    if (
      sysType === OsEventTypeList.DOUBLE_CLICK_EVENT ||
      textType === OsEventTypeList.DOUBLE_CLICK_EVENT
    ) {
      callbacks.onAction('double_tap');
      return;
    }

    if (textType === OsEventTypeList.SCROLL_TOP_EVENT) {
      callbacks.onAction('swipe_up');
      return;
    }

    if (textType === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
      callbacks.onAction('swipe_down');
      return;
    }

    if (sysType === OsEventTypeList.CLICK_EVENT || textType === OsEventTypeList.CLICK_EVENT) {
      callbacks.onAction('tap');
      return;
    }

    if (
      sysType === OsEventTypeList.SYSTEM_EXIT_EVENT ||
      sysType === OsEventTypeList.ABNORMAL_EXIT_EVENT
    ) {
      callbacks.onAction('exit');
    }
  });

  return {
    connected: true,
    async renderText(content: string) {
      pendingContent = content;
      if (timer === null) {
        timer = window.setTimeout(flushRender, 120);
      }
    },
    async setMicrophone(enabled: boolean) {
      try {
        return await bridge.audioControl(enabled, AudioInputSource.Glasses);
      } catch {
        return false;
      }
    },
    async shutdown() {
      try {
        await bridge.audioControl(false);
        await bridge.shutDownPageContainer(1);
      } catch {
        // Ignore shutdown errors on disconnect
      }
    },
    dispose() {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      bridge.audioControl(false).catch(() => undefined);
      unsubscribe();
    },
  };
}

function waitForBridgeWithTimeout(timeoutMs: number): Promise<EvenAppBridge | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    waitForEvenAppBridge()
      .then((bridge) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(bridge);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(null);
        }
      });
  });
}
