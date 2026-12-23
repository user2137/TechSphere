export interface CategoryConfig {
  id: string;
  slug: string;
  name: string;
  description: string;
  accentColor: string;
}

export const CATEGORIES: CategoryConfig[] = [
  {
    id: 'artificial-intelligence',
    slug: 'artificial-intelligence',
    name: 'Artificial Intelligence',
    description: 'Machine learning breakthroughs, AI research, foundation models, and enterprise AI.',
    accentColor: '#2563EB',
  },
  {
    id: 'generative-ai',
    slug: 'generative-ai',
    name: 'Generative AI',
    description: 'LLMs, multimodal models, image/video synthesis, and AI agents.',
    accentColor: '#7C3AED',
  },
  {
    id: 'cybersecurity',
    slug: 'cybersecurity',
    name: 'Cybersecurity',
    description: 'Threat intelligence, zero-day vulnerabilities, privacy, and enterprise defense.',
    accentColor: '#DC2626',
  },
  {
    id: 'programming',
    slug: 'programming',
    name: 'Programming',
    description: 'Programming languages, compilers, frameworks, and open-source ecosystems.',
    accentColor: '#059669',
  },
  {
    id: 'software-development',
    slug: 'software-development',
    name: 'Software Development',
    description: 'Engineering practices, DevOps, architecture, testing, and developer tools.',
    accentColor: '#0D9488',
  },
  {
    id: 'smartphones-gadgets',
    slug: 'smartphones-gadgets',
    name: 'Smartphones & Gadgets',
    description: 'Mobile hardware, silicon, wearables, laptops, and consumer electronics.',
    accentColor: '#D97706',
  },
  {
    id: 'cloud-computing',
    slug: 'cloud-computing',
    name: 'Cloud Computing',
    description: 'Cloud infrastructure, Kubernetes, serverless, edge computing, and FinOps.',
    accentColor: '#0284C7',
  },
  {
    id: 'startups-business',
    slug: 'startups-business',
    name: 'Startups & Business',
    description: 'Venture capital, acquisitions, tech policy, earnings, and market shifts.',
    accentColor: '#4F46E5',
  },
  {
    id: 'technology',
    slug: 'technology',
    name: 'Technology',
    description: 'Global technology trends, digital society, regulation, and industry news.',
    accentColor: '#1E293B',
  },
  {
    id: 'science-innovation',
    slug: 'science-innovation',
    name: 'Science & Innovation',
    description: 'Quantum computing, biotech, clean energy, and frontier scientific research.',
    accentColor: '#16A34A',
  },
  {
    id: 'robotics',
    slug: 'robotics',
    name: 'Robotics',
    description: 'Humanoid robots, industrial automation, autonomous systems, and mechatronics.',
    accentColor: '#EA580C',
  },
  {
    id: 'gaming',
    slug: 'gaming',
    name: 'Gaming',
    description: 'Game engines, GPUs, consoles, cloud gaming, and interactive entertainment.',
    accentColor: '#9333EA',
  },
  {
    id: 'operating-systems',
    slug: 'operating-systems',
    name: 'Operating Systems',
    description: 'Linux, Windows, macOS, Android, iOS, and kernel-level engineering.',
    accentColor: '#334155',
  },
  {
    id: 'internet-networking',
    slug: 'internet-networking',
    name: 'Internet & Networking',
    description: '5G/6G, fiber, satellite internet, DNS, protocols, and web standards.',
    accentColor: '#0891B2',
  },
  {
    id: 'data-science',
    slug: 'data-science',
    name: 'Data Science',
    description: 'Data engineering, analytics, vector databases, and statistical modeling.',
    accentColor: '#4338CA',
  },
  {
    id: 'space-technology',
    slug: 'space-technology',
    name: 'Space Technology',
    description: 'Launch vehicles, satellites, orbital infrastructure, and deep-space exploration.',
    accentColor: '#0F172A',
  },
];

export const CATEGORY_BY_SLUG = new Map<string, CategoryConfig>(
  CATEGORIES.map((c) => [c.slug, c])
);

export const CATEGORY_BY_NAME = new Map<string, CategoryConfig>(
  CATEGORIES.map((c) => [c.name.toLowerCase(), c])
);
