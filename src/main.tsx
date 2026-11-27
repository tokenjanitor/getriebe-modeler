import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@base-ui/react/button';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { BpmnPropertiesPanelModule, BpmnPropertiesProviderModule } from 'bpmn-js-properties-panel';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/assets/properties-panel.css';
import './style.css';

function App() {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!canvas.current || !panel.current) return;
    const modeler = new BpmnModeler({ container: canvas.current, propertiesPanel: { parent: panel.current }, additionalModules: [BpmnPropertiesPanelModule, BpmnPropertiesProviderModule] });
    void modeler.createDiagram().catch((reason: unknown) => setError(String(reason)));
    return () => modeler.destroy();
  }, []);
  return <main className="workspace"><header className="bar"><div><strong>Getriebe</strong><span className="product">Modeler</span></div><span className="status">Offline</span><Button onClick={() => { if (window.confirm('Discard the current diagram and start a new one?')) location.reload(); }}>New diagram</Button></header><div className="editor"><div className="canvas" ref={canvas} aria-label="BPMN diagram"/><aside className="properties" ref={panel} aria-label="Properties"/></div>{error && <p role="alert">{error}</p>}</main>;
}

createRoot(document.getElementById('root')!).render(<App />);
