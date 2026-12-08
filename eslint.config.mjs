import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'

export default defineConfig([
  ...nextVitals,
  {
    rules:{
      'react/no-unescaped-entities':'warn',
      'react-hooks/immutability':'warn',
      'react-hooks/set-state-in-effect':'warn',
    },
  },
  globalIgnores(['.next/**','out/**','next-env.d.ts','lib/database.generated.ts','.vercel/**']),
])
