import WorkspaceClient from './components/workspace-client'
import { LocalWorkGate } from './components/local-work-gate'
import './pisi.css'
import './mobile.css'
import { getSellablePasses } from '../../lib/stripe/sellable-passes'
import { isAgenticWorkspaceAvailable, isAgentWebResearchAvailable, isServerAutopilotAvailable } from '../../lib/deployment/agentic-availability'

export const dynamic = 'force-dynamic'

export default function PisiPage() {
  return <LocalWorkGate><WorkspaceClient agenticAvailable={isAgenticWorkspaceAvailable()} webResearchAvailable={isAgentWebResearchAvailable()} serverAutopilotAvailable={isServerAutopilotAvailable()} sellablePasses={getSellablePasses()} /></LocalWorkGate>
}
