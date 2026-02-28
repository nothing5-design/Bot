FROM node:20-slim

WORKDIR /app

COPY package.json ./
RUN npm install --production

COPY . .

# Create session directory
RUN mkdir -p auth_sessions

EXPOSE 3000
CMD ["node", "index.js"]
