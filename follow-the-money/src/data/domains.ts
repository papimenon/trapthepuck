import type { Domain } from '../types';
import { STAGES } from '../types';

const idx = (s: (typeof STAGES)[number]) => STAGES.indexOf(s);

/** The five pre-seeded domain profiles. Definitions are editorial summaries, not claims about the real world. */
export const DOMAINS: Domain[] = [
  {
    id: 'agentic-ai',
    name: 'Agentic AI',
    definition:
      'Software in which AI models plan, call tools and take multi-step actions with limited supervision: agent platforms, enterprise agents, the infrastructure that makes agents reliable, and the security layer around them.',
    subSegments: [
      { id: 'platforms', name: 'Agent platforms & frameworks', color: '#2dd4bf', description: 'Frameworks and hosted runtimes for building and orchestrating agents.' },
      { id: 'enterprise', name: 'Enterprise agents', color: '#fbbf24', description: 'Vertical or workflow agents sold into enterprises.' },
      { id: 'infra', name: 'Agent infrastructure', color: '#60a5fa', description: 'Memory, evaluation, observability and tool-connectivity layers.' },
      { id: 'security', name: 'Agent security & identity', color: '#f472b6', description: 'Identity, policy and guardrails for autonomous agents.' },
    ],
    defaultFilters: { startups: { maturityMin: idx('Seed'), maturityMax: idx('Series D') } },
  },
  {
    id: 'embodied-ai',
    name: 'Embodied AI',
    definition:
      'AI that perceives and acts in the physical world: robot foundation models, humanoid and mobile robots, simulation and data engines, and the components they depend on.',
    subSegments: [
      { id: 'foundation', name: 'Robot foundation models', color: '#a78bfa', description: 'General-purpose policies and world models for robots.' },
      { id: 'humanoid', name: 'Humanoid & mobile robots', color: '#fb923c', description: 'Full-stack robot makers.' },
      { id: 'simdata', name: 'Simulation & data engines', color: '#34d399', description: 'Sim, teleop and synthetic-data tooling.' },
      { id: 'components', name: 'Robot components', color: '#f87171', description: 'Actuators, tactile sensing and compute modules.' },
    ],
    defaultFilters: { startups: { maturityMin: idx('Seed'), maturityMax: idx('Series E'), totalRaisedMinUsd: 2_000_000 } },
  },
  {
    id: 'pqc',
    name: 'Post-quantum cryptography',
    definition:
      'Cryptography designed to resist attacks by large quantum computers: PQC libraries and migration tooling, cryptographic inventory and agility, hardware roots of trust, and quantum-safe communications.',
    subSegments: [
      { id: 'libraries', name: 'PQC libraries & migration', color: '#38bdf8', description: 'Libraries, protocol stacks and migration services.' },
      { id: 'agility', name: 'Crypto discovery & agility', color: '#facc15', description: 'Inventory, risk scoring and automated rotation.' },
      { id: 'hardware', name: 'Hardware & HSM', color: '#c084fc', description: 'Secure elements, HSMs and accelerators.' },
      { id: 'comms', name: 'Quantum-safe comms', color: '#4ade80', description: 'VPNs, messaging and PKI with PQC.' },
    ],
    defaultFilters: { startups: { maturityMin: idx('Pre-seed'), maturityMax: idx('Series C'), totalRaisedMinUsd: 500_000 } },
  },
  {
    id: 'quantum-networking',
    name: 'Quantum networking',
    definition:
      'Networks that distribute entanglement or quantum keys: QKD links, quantum repeaters and memories, network control software, and photonic interconnects between quantum processors.',
    subSegments: [
      { id: 'qkd', name: 'QKD & secure links', color: '#22d3ee', description: 'Quantum key distribution systems and service providers.' },
      { id: 'repeaters', name: 'Repeaters & memories', color: '#f0abfc', description: 'Quantum memories and repeater hardware.' },
      { id: 'netsoftware', name: 'Network software & OS', color: '#fde047', description: 'Control planes, schedulers and simulators.' },
      { id: 'interconnect', name: 'Photonic interconnects', color: '#86efac', description: 'Transducers and links between quantum processors.' },
    ],
    defaultFilters: { startups: { maturityMin: idx('Pre-seed'), maturityMax: idx('Series C'), totalRaisedMinUsd: 500_000, lastRoundWithinYears: 6 } },
  },
  {
    id: 'physics-native-ai',
    name: 'Physics-native AI',
    definition:
      'AI built on physical substrates or physical laws: photonic and analog accelerators, neuromorphic and thermodynamic computing, and physics-informed simulation models.',
    subSegments: [
      { id: 'photonic', name: 'Photonic accelerators', color: '#fb7185', description: 'Optical compute for AI workloads.' },
      { id: 'neuromorphic', name: 'Neuromorphic & analog', color: '#5eead4', description: 'Event-driven and in-memory analog compute.' },
      { id: 'thermo', name: 'Thermodynamic / probabilistic', color: '#fdba74', description: 'Noise- and energy-based computing.' },
      { id: 'physicsml', name: 'Physics-informed models', color: '#93c5fd', description: 'Surrogate models and simulators constrained by physics.' },
    ],
    defaultFilters: { startups: { maturityMin: idx('Pre-seed'), maturityMax: idx('Series C'), totalRaisedMinUsd: 500_000, lastRoundWithinYears: 7 } },
  },
];

/** Name stems for fictional startups, 24 per domain (fiction; resemblance to real companies is coincidental). */
export const STEMS: Record<string, string[]> = {
  'agentic-ai': ['Relay', 'Plover', 'Conduit', 'Waymark', 'Tessera', 'Foldline', 'Quillwork', 'Marlin', 'Driftwood', 'Cairn', 'Halyard', 'Ostia', 'Sprocket', 'Bramble', 'Kiln', 'Parable', 'Gantry', 'Tandem', 'Rookery', 'Pennant', 'Alder', 'Skein', 'Lodestar', 'Mirelle', 'Tamarind', 'Fenwick', 'Cobble', 'Ibex'],
  'embodied-ai': ['Ferrule', 'Gantline', 'Torvik', 'Sinew', 'Axiom Reach', 'Camber', 'Pivotal Arm', 'Stride', 'Tarn', 'Gimbal', 'Mantis', 'Rivet', 'Quarrel', 'Ostler', 'Lathe', 'Brindle', 'Cleat', 'Harrow', 'Jessup', 'Knoll', 'Wren', 'Spindle', 'Tuck', 'Vellum'],
  pqc: ['Lattice Rook', 'Cipherwell', 'Bastion Keep', 'Latchkey', 'Merlon', 'Portcullis', 'Cryptid', 'Stonegate', 'Vaulted', 'Keystone Arc', 'Sigil', 'Moat', 'Rampart', 'Turret', 'Warden', 'Postern', 'Barbican', 'Drawbridge', 'Palisade'],
  'quantum-networking': ['Entangle Row', 'Qubit Mill', 'Photon Quay', 'Fathom Link', 'Heron Optics', 'Skyline Q', 'Teleport Bay', 'Nodal', 'Aether Span', 'Coherence Co', 'Mooring', 'Relay Quanta', 'Strand', 'Lumen Fiber', 'Bellwether Q', 'Tether', 'Halo Weave'],
  'physics-native-ai': ['Lightbridge', 'Entropy Loom', 'Spiral Gate', 'Phonon', 'Fluxwork', 'Resonant', 'Tidal Core', 'Eddy', 'Prism Logic', 'Sparkline', 'Membrane', 'Wavelet', 'Kelvin Row', 'Ripple', 'Photoloom', 'Anneal', 'Oscillate', 'Gradient Field', 'Hysteresis', 'Boltzmann Yard', 'Stator'],
};

export const SUFFIXES: Record<string, string[]> = {
  'agentic-ai': ['AI', 'Labs', 'Agents', 'Systems', 'Works'],
  'embodied-ai': ['Robotics', 'Dynamics', 'Machines', 'Labs', 'Systems'],
  pqc: ['Security', 'Labs', 'Systems', 'Crypto', 'Technologies'],
  'quantum-networking': ['Quantum', 'Networks', 'Photonics', 'Labs', 'Systems'],
  'physics-native-ai': ['Compute', 'Photonics', 'Labs', 'Systems', 'Silicon'],
};

export const CONTEXT_COMPANIES: Record<string, string[]> = {
  'agentic-ai': ['Gigaline Cloud', 'Meridian Software Group'],
  'embodied-ai': ['Ironbridge Automation', 'Titanforge Industries'],
  pqc: ['Obsidian Networks Corp', 'Halberd Semiconductor'],
  'quantum-networking': ['Arcturus Telecom', 'Stratus Optical Corp'],
  'physics-native-ai': ['Nimbus Chip Holdings', 'Solstice Instruments'],
};

/** Approach blurbs per sub-segment (fictional; used for the technology summary). */
export const APPROACHES: Record<string, string[]> = {
  platforms: ['Open orchestration runtime with durable state and tool sandboxing.', 'Graph-based planner that decomposes tasks across specialised sub-agents.', 'Managed agent hosting with per-run cost and latency budgets.'],
  enterprise: ['Back-office workflow agents integrated with ERP and ticketing systems.', 'Domain-tuned agents for finance operations with human approval gates.', 'Customer-operations agents that resolve cases end to end.'],
  infra: ['Long-term memory store with retrieval policies tuned for agents.', 'Trace-level evaluation and regression testing for agent runs.', 'Tool-connectivity layer exposing enterprise APIs via typed schemas.'],
  security: ['Per-agent identity and scoped credentials with just-in-time grants.', 'Runtime policy engine that vets tool calls before execution.', 'Red-team simulator for prompt-injection and tool-abuse paths.'],
  foundation: ['Vision-language-action policy trained on multi-embodiment demonstrations.', 'World-model pretraining with fine-tuning on customer robots.', 'Language-conditioned manipulation policies with on-device inference.'],
  humanoid: ['Bipedal humanoid targeting warehouse tote handling.', 'Wheeled dual-arm mobile manipulator for light industry.', 'Modular quadruped platform for inspection tasks.'],
  simdata: ['Physics-accurate simulation with automatic domain randomisation.', 'Teleoperation capture rigs producing labelled demonstration data.', 'Synthetic scene generation for manipulation benchmarks.'],
  components: ['Quasi-direct-drive actuators tuned for torque density.', 'High-resolution tactile skin for dexterous hands.', 'Low-power perception compute modules for mobile robots.'],
  libraries: ['Hybrid KEM/signature libraries with formally verified cores.', 'Migration toolkit that wraps legacy TLS endpoints with PQC.', 'Managed service for staged PQC rollout in enterprise PKI.'],
  agility: ['Automated cryptographic inventory across code, binaries and traffic.', 'Risk scoring of crypto assets by data-lifetime exposure.', 'Policy-driven rotation orchestrator for algorithm changes.'],
  hardware: ['HSM with native lattice-based signing acceleration.', 'Secure element supporting algorithm updates in the field.', 'FPGA accelerators for PQC handshakes at line rate.'],
  comms: ['PQC-enabled site-to-site VPN appliance.', 'End-to-end messaging with hybrid post-quantum key exchange.', 'Quantum-safe PKI as a service.'],
  qkd: ['Fibre-based QKD for metro links with trusted-node relays.', 'Satellite-assisted key distribution for long-haul links.', 'Chip-scale QKD transceivers for data-centre interconnect.'],
  repeaters: ['Rare-earth-doped crystal quantum memory.', 'Trapped-ion repeater node prototype.', 'Solid-state spin memory with telecom-band interface.'],
  netsoftware: ['Quantum network control plane with entanglement scheduling.', 'Discrete-event simulator for quantum network design.', 'Network OS abstracting heterogeneous quantum hardware.'],
  interconnect: ['Microwave-to-optical transducers for superconducting qubits.', 'Photonic links between modular quantum processors.', 'Integrated photonics for entanglement distribution.'],
  photonic: ['Silicon-photonic matrix engine for transformer inference.', 'Optical interconnect fabric for AI clusters.', 'Free-space optical tensor core.'],
  neuromorphic: ['Event-driven spiking processor for edge inference.', 'Analog in-memory compute arrays for low-power AI.', 'Memristive crossbar accelerators.'],
  thermo: ['Probabilistic bit hardware for sampling-heavy workloads.', 'Thermodynamic accelerators for diffusion-model sampling.', 'Noise-driven optimisation chips.'],
  physicsml: ['Physics-informed neural surrogates for CFD.', 'Differentiable simulators for materials discovery.', 'Operator-learning models for weather and climate subproblems.'],
};
