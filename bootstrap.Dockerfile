FROM node:24-alpine@sha256:315dfd2667ee8871f17e3ff68ceb3712a85c42f50356853103d1d341e7b5fb70
WORKDIR /app
COPY bootstrap.mjs identity.js package.json ./
USER node
ENV BOOTSTRAP_DIR=/etc/opencode
EXPOSE 8090
CMD ["node","bootstrap.mjs"]
