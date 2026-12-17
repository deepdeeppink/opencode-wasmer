FROM node:24-alpine@sha256:315dfd2667ee8871f17e3ff68ceb3712a85c42f50356853103d1d341e7b5fb70
WORKDIR /app
COPY node_modules/ws ./node_modules/ws
COPY node_modules/ipaddr.js ./node_modules/ipaddr.js
COPY node_modules/@mercuryworkshop/wisp-js ./node_modules/@mercuryworkshop/wisp-js
COPY wisp/server.mjs wisp/access.mjs ./wisp/
COPY package.json server.mjs bootstrap.mjs identity.js ./
COPY dist-offline/ ./dist-offline/
ENV BOOTSTRAP_DIR=/etc/opencode
USER 1000:1000
EXPOSE 8080 4000
CMD ["node","server.mjs"]
