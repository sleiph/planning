import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

// O texto vem de outra pessoa: o react-markdown ignora HTML cru e descarta URLs perigosas
const components = {
  // abre em outra aba, pra ninguém sair da sala sem querer
  a: ({ node, href, children }) => {
    if (!href) return <span>{children}</span>; // URL descartada por ser perigosa
    const image = node.children.find((child) => child.tagName === 'img');
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {image ? image.properties.alt || 'imagem' : children}
      </a>
    );
  },
  // imagem vira link: carregar direto entregaria o IP de todo mundo da sala pra quem hospeda
  img: ({ src, alt }) => (
    <a href={src} target="_blank" rel="noopener noreferrer">
      {alt || 'imagem'}
    </a>
  )
};

export default function Markdown({ children, className = '' }) {
  return (
    <div className={`markdown ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
