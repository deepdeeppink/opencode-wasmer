# Static deployment

Follow the README build steps. The web build fetches the pinned OpenCode source and uses its frozen Bun lockfile. The guest build uses npm dependencies. Prefetch stores WebC files in .registry-cache. The offline build checks the six locked hashes and serves the Wasmer registry locally.

Serve dist-offline over HTTPS or loopback with COOP same-origin and COEP require-corp. Use an isolated origin. Set VITE_WISP_URL during build or serve /sdk/network.json with wispOrigin set to the operator's HTTPS origin. The default endpoint is ws://127.0.0.1:4000/. Model requests still need connectivity.

Deployment manifests retain legacy resource names. Review host names, images and destination policies before deployment. No cluster deployment was tested.
