import { CodeBlock } from '@ryanhelms/ui';
import type { ReactElement } from 'react';
import type { ContractJsonSchema } from '../../../../lib/types.mts';
import type { Contract } from '../types';

interface SchemaProps {
  readonly label: string;
  readonly schema: ContractJsonSchema;
  readonly contract: Contract;
}

function displayType(schema: ContractJsonSchema): string {
  if (schema.$ref) return schema.$ref.split('/').at(-1) ?? schema.$ref;
  if (schema.enum) return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (schema.oneOf) return schema.oneOf.map(displayType).join(' | ');
  if (schema.items) return displayType(schema.items) + '[]';
  if (schema.type === 'object' && typeof schema.additionalProperties === 'object') {
    return 'map<string, ' + displayType(schema.additionalProperties) + '>';
  }
  if (typeof schema.type === 'string') return schema.type;
  return schema.type?.join(' | ') || 'See schema';
}

function constraints(schema: ContractJsonSchema): string {
  const items = [
    schema.default !== undefined && 'Default ' + JSON.stringify(schema.default),
    schema.minimum !== undefined && 'Minimum ' + schema.minimum,
    schema.minLength !== undefined && 'Minimum length ' + schema.minLength,
    schema.description,
  ];
  return items.filter(Boolean).join(' · ');
}

export function SchemaPanel({ label, schema, contract }: SchemaProps): ReactElement {
  const resolved = schema.$ref ? contract.models?.[displayType(schema)] ?? schema : schema;
  const fields = Object.entries(resolved.properties ?? {});
  return (
    <section>
      <h2>{label}</h2>
      {schema.$ref && (
        <p>
          Model <code>{displayType(schema)}</code>
        </p>
      )}
      {fields.length ? (
        <table className="atlas-fields" aria-label={label}>
          <thead>
            <tr>
              <th>Field</th>
              <th>Type</th>
              <th>Required</th>
            </tr>
          </thead>
          <tbody>
            {fields.map(([name, prop]) => (
              <tr key={name}>
                <th scope="row">
                  <code>{name}</code>
                </th>
                <td>
                  <code>{displayType(prop)}</code>
                  <small>{constraints(prop)}</small>
                </td>
                <td>{resolved.required?.includes(name) ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>
          No named fields. Pass an empty object <code>{'{}'}</code> for this request.
        </p>
      )}
      <details>
        <summary>{label} schema</summary>
        <CodeBlock language="json" label={label + ' schema'} code={JSON.stringify(resolved, null, 2)} />
      </details>
    </section>
  );
}

export interface ContractProps {
  readonly contract: Contract;
}

export function Models({ contract }: ContractProps): ReactElement | null {
  if (!contract.models) return null;
  return (
    <section>
      <h2>Data models</h2>
      {Object.entries(contract.models).map(([key, schema]) => (
        <details key={key}>
          <summary>{key}</summary>
          <CodeBlock language="json" label={key} code={JSON.stringify(schema, null, 2)} />
        </details>
      ))}
    </section>
  );
}
