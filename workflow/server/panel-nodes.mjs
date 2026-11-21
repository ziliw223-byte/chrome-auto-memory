import { l4ContractFields } from '../../runner/panel/l1-l4-contract.mjs';

const fail = (error, uncertain = false) => ({ ok: false, error, uncertain });
const output = outputs => ({ ok: true, outputs });
const linkIdentity = links => [links.platform, links.book, links.context?.executionDigest, links.contracts.map(contract => contract.命名码)];
const requireHuman = error => ({ ok: false, error, needHuman: true });

export function panelNodes({ platforms, runL1, jzSession, ingest, saveStrategy }) {
  const handlers = {
    tier: ({ unit }) => output({ tier: unit.tier }),
    books: ({ unit }) => output({ books: unit.book }),
    'jz-session': async ({ inputs, resumed, onScan }) => {
      const result = await jzSession(inputs.tier, resumed, undefined, onScan);
      return result.ok ? output({ sessionKey: result.sessionKey }) : result;
    },
    ocean: async ({ inputs }) => {
      const { tier, links } = inputs;
      if (links.context?.l1Only) return fail('l1-only-tier');
      if (links.context?.libIn === false) return output({ products: { rows: [], source: linkIdentity(links) } });
      const products = [];
      for (const contract of links.contracts) {
        const result = await ingest({
          acc: tier.acc, chain: tier.chain, accSet: tier.id, accSetContext: links.context,
          book: links.book, platform: links.platform, startCh: contract['首个付费章'],
          mark: contract['标号'], gender: contract['男女频'], confirmReal: true,
        });
        if (!result.ok) return { ...result, uncertain: result.uncertain || products.length > 0 };
        products.push(result.product);
      }
      return output({ products: { rows: products, source: linkIdentity(links) } });
    },
    chliang: async ({ inputs, id }) => {
      const { tier, links, products } = inputs;
      if (links.context?.l1Only) return fail('l1-only-tier');
      if (JSON.stringify(products.source) !== JSON.stringify(linkIdentity(links))) return fail('product-source-mismatch');
      const strategies = [];
      for (const [index, contract] of links.contracts.entries()) {
        const result = await saveStrategy({
          acc: tier.acc, accSet: tier.id, accSetContext: links.context,
          accSetDigest: links.context?.digest, confirmReal: true, autoSubmit: false,
          clientRunId: id + '-' + index,
          row: {
            book: links.book, platform: links.platform, chain: tier.chain,
            ...l4ContractFields(contract, links.platform), ingest: products.rows[index],
          },
        });
        if (!result.ok) return fail(result.error || 'strategy-save-failed', strategies.length > 0 || result.saveState !== 'not-sent');
        strategies.push({ strategyId: result.strategyId, saveState: result.saveState });
      }
      return output({ strategies });
    },
    l4: ({ inputs }) => output({ archived: inputs.strategies }),
  };

  for (const platform of platforms) {
    handlers[platform] = async ({ inputs, resumed, onScan }) => {
      const { tier, books, sessionKey } = inputs;
      if (platform === 'jz') {
        const result = await jzSession(tier, resumed, sessionKey, onScan);
        if (!result.ok) return result;
      }
      const result = await runL1(platform, tier.acc, [books], true, tier.chain, tier.id);
      const row = result.results?.[0];
      if (!row?.ok) {
        if (!row && platform === 'jz' && result.needHuman) return requireHuman(result.error);
        return fail(result.error || (row?.timeout ? 'l1-timeout' : 'l1-runner-failed'), row?.timeout === true);
      }
      const contracts = Array.isArray(row.contract) ? row.contract : [row.contract];
      return output({ links: { platform, book: row.book, contracts, context: row.accSetContext } });
    };
  }
  return handlers;
}
