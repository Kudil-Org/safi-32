import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020Module from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import type { ValidateFunction } from "ajv";

type AjvInstance = {
  addSchema(schema: Record<string, unknown>): void;
  compile(schema: Record<string, unknown>): ValidateFunction;
};
type AjvConstructor = new (opts?: Record<string, unknown>) => AjvInstance;
type AddFormatsFn = (ajv: AjvInstance) => void;

const Ajv2020 =
  (Ajv2020Module as unknown as { default?: AjvConstructor }).default ??
  (Ajv2020Module as unknown as AjvConstructor);
const addFormats =
  (addFormatsModule as unknown as { default?: AddFormatsFn }).default ??
  (addFormatsModule as unknown as AddFormatsFn);

function loadSchemaJson(relPath: string): Record<string, unknown> {
  const fullPath = resolve(process.cwd(), relPath);
  return JSON.parse(readFileSync(fullPath, "utf8")) as Record<string, unknown>;
}

export class RegistryValidator {
  private readonly ajv: AjvInstance;
  private readonly validateRootMetaFn: ValidateFunction;
  private readonly validateTemplateEnvelopeFn: ValidateFunction;
  private readonly validateInstanceEnvelopeFn: ValidateFunction;
  private readonly validateProjectionFn: ValidateFunction;
  private readonly validateHistoryEventFn: ValidateFunction;

  constructor() {
    this.ajv = new Ajv2020({
      allErrors: true,
      strict: false,
      validateFormats: true
    });
    addFormats(this.ajv);

    const rootMeta = loadSchemaJson("schemas/root-meta.schema.json");
    const templateEnvelope = loadSchemaJson("schemas/template-envelope.schema.json");
    const projection = loadSchemaJson("schemas/projection.schema.json");
    const instanceEnvelope = loadSchemaJson("schemas/instance-envelope.schema.json");
    const historyEvent = loadSchemaJson("schemas/history-event.schema.json");

    this.ajv.addSchema(projection);
    this.validateRootMetaFn = this.ajv.compile(rootMeta);
    this.validateTemplateEnvelopeFn = this.ajv.compile(templateEnvelope);
    this.validateProjectionFn = this.ajv.compile(projection);
    this.validateInstanceEnvelopeFn = this.ajv.compile(instanceEnvelope);
    this.validateHistoryEventFn = this.ajv.compile(historyEvent);
  }

  private assertValid(fn: ValidateFunction, data: unknown, label: string): void {
    const ok = fn(data);
    if (!ok) {
      const details = (fn.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
      throw new Error(`${label} validation failed: ${details}`);
    }
  }

  validateChildSchemaAgainstRootMeta(schema: unknown): void {
    this.assertValid(this.validateRootMetaFn, schema, "Child schema vs Root meta-schema");
  }

  validateTemplateEnvelope(envelope: unknown): void {
    this.assertValid(this.validateTemplateEnvelopeFn, envelope, "Template envelope");
  }

  validateInstanceEnvelope(envelope: unknown): void {
    this.assertValid(this.validateInstanceEnvelopeFn, envelope, "Instance envelope");
  }

  validateProjection(projection: unknown): void {
    this.assertValid(this.validateProjectionFn, projection, "Registration projection");
  }

  validateHistoryEvent(event: unknown): void {
    this.assertValid(this.validateHistoryEventFn, event, "History event");
  }

  validateConfigurationAgainstTemplateSchema(configuration: unknown, templateSchema: Record<string, unknown>): void {
    const fn = this.ajv.compile(templateSchema);
    this.assertValid(fn, configuration, "Instance configuration vs exact Template schema");
  }
}
