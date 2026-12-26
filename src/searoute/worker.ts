import landUrl from 'world-atlas/land-10m.json?url';
import type { LandTopology } from './mask.ts';
import type { WorkerReply, WorkerRequest } from './protocol.ts';
import { RouteError, SeaRouter } from './router.ts';

interface WorkerScope {
  postMessage(message: WorkerReply, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;
const cancelled = new Set<number>();
const resumers: (() => void)[] = [];
const channel = new MessageChannel();
channel.port1.onmessage = () => {
  const resume = resumers.shift();
  if (resume) resume();
};

function pause(): Promise<void> {
  return new Promise((resolve) => {
    resumers.push(resolve);
    channel.port2.postMessage(0);
  });
}

let routerPromise: Promise<SeaRouter> | null = null;
let maskMs = 0;

function loadRouter(): Promise<SeaRouter> {
  if (!routerPromise) {
    routerPromise = (async () => {
      const started = performance.now();
      const response = await fetch(landUrl);
      if (!response.ok) throw new Error(`Land data request failed with status ${response.status}`);
      const topology = (await response.json()) as LandTopology;
      const router = new SeaRouter(topology);
      maskMs = performance.now() - started;
      return router;
    })();
    routerPromise.catch(() => {
      routerPromise = null;
    });
  }
  return routerPromise;
}

async function handle(request: WorkerRequest): Promise<void> {
  if (request.type === 'cancel') return;
  const id = request.id;
  try {
    if (cancelled.has(id)) throw new RouteError('aborted', 'Sea route search was aborted');
    const router = await loadRouter();
    if (request.type === 'warm') {
      scope.postMessage({ type: 'warm', id, maskMs });
      return;
    }
    if (request.type === 'raster') {
      const cells = router.mask.raster(
        request.west,
        request.south,
        request.east,
        request.north,
        request.width,
        request.height,
      );
      scope.postMessage({ type: 'raster', id, cells, width: request.width, height: request.height }, [cells.buffer]);
      return;
    }
    if (cancelled.has(id)) throw new RouteError('aborted', 'Sea route search was aborted');
    const output = await router.route(request.from, request.to, { pause, aborted: () => cancelled.has(id) });
    const points = output.points.slice();
    scope.postMessage({ type: 'route', id, points, stats: output.stats, maskMs }, [points.buffer]);
  } catch (error) {
    const code = error instanceof RouteError ? error.code : 'failed';
    const message = error instanceof Error ? error.message : String(error);
    scope.postMessage({ type: 'error', id, code, message });
  } finally {
    cancelled.delete(id);
  }
}

let queue: Promise<void> = Promise.resolve();

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === 'cancel') {
    cancelled.add(request.id);
    return;
  }
  queue = queue.then(() => handle(request));
};
