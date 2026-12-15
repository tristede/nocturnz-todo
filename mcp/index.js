import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createAuthenticator } from './auth.js';
import { loadConfig } from './config.js';
import { createRepository } from './repository.js';
import { createApp } from './server.js';

const config = loadConfig(process.env);
const firebase = initializeApp({ projectId: config.projectId });
const app = createApp(config, createAuthenticator(config, getAuth(firebase)), createRepository(getFirestore(firebase)));
app.listen(Number(process.env.PORT || 8091), config.local ? '127.0.0.1' : '0.0.0.0', () => {
  console.log('NZ Todo MCP · bac à sable prêt');
});
