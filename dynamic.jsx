import React from "react";
export default (load) => React.lazy(async () => ({ default: await load() }));
