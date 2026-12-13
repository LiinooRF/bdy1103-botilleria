FROM node:22-slim
WORKDIR /opt/app

COPY web-servidor/package.json web-servidor/package-lock.json web-servidor/
RUN cd web-servidor && npm ci --omit=dev

COPY web-servidor/servidor.js web-servidor/
COPY web-servidor/datos-mongo web-servidor/datos-mongo
COPY web web
COPY codigo-oracle codigo-oracle

EXPOSE 8899
CMD ["node", "web-servidor/servidor.js"]
