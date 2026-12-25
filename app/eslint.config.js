import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';
export default tseslint.config({ignores:['**/dist/**','**/node_modules/**','**/generated/**']},js.configs.recommended,...tseslint.configs.recommended,{files:['**/*.{ts,tsx}'],languageOptions:{globals:{...globals.browser,...globals.node}},plugins:{'react-hooks':hooks},rules:{'react-hooks/rules-of-hooks':'error','react-hooks/exhaustive-deps':'warn','@typescript-eslint/no-explicit-any':'error'}},
  // Package boundaries: the browser and the shared packages never reach into the server, and the server never into the browser.
  {files:['apps/web/src/**/*.{ts,tsx}','packages/*/src/**/*.{ts,tsx}'],ignores:['**/*.test.{ts,tsx}'],rules:{'no-restricted-imports':['error',{patterns:[{group:['**/apps/api/**','**/api/src/**','@kost/api','@nestjs/*','@prisma/*'],message:'Server code is not available to the browser or shared packages.'}]}]}},
  {files:['packages/*/src/**/*.{ts,tsx}'],ignores:['**/*.test.{ts,tsx}'],rules:{'no-restricted-imports':['error',{patterns:[{group:['**/apps/**','@kost/web','@kost/api','@nestjs/*','@prisma/*'],message:'Shared packages do not depend on an application.'}]}]}},
  {files:['apps/api/src/**/*.ts'],ignores:['**/*.spec.ts'],rules:{'no-restricted-imports':['error',{patterns:[{group:['**/apps/web/**','**/web/src/**','@kost/web','@kost/ui','@kost/mock-api','react','react-dom'],message:'Browser code is not available to the server.'}]}]}});
