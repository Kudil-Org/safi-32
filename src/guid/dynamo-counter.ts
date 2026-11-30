import {
  DynamoDBClient,
  UpdateItemCommand,
  GetItemCommand,
  ConditionalCheckFailedException
} from "@aws-sdk/client-dynamodb";
import { encodeSafiUuidV8, MAX_COUNTER_62, MAX_TIMESTAMP_MS } from "./uuidv8.js";

export interface GuidIssuer {
  issueGuid(nowMs?: bigint): Promise<{ guid: string; counter: string; timestampMs: string }>;
  getHighWaterMark(): Promise<string>;
}

/**
 * Protected single GUID counter authority backed by DynamoDB atomic update.
 * Uses exact decimal strings / BigInt (never JS Number) and refuses overflow.
 * Never resets counter on clock regression.
 */
export class DynamoGuidAuthority implements GuidIssuer {
  private readonly client: DynamoDBClient;
  private readonly tableName: string;
  private readonly counterKey: string;

  constructor(opts: { region: string; tableName: string; counterKey: string; client?: DynamoDBClient }) {
    this.client = opts.client ?? new DynamoDBClient({ region: opts.region });
    this.tableName = opts.tableName;
    this.counterKey = opts.counterKey;
  }

  async issueGuid(nowMs: bigint = BigInt(Date.now())): Promise<{ guid: string; counter: string; timestampMs: string }> {
    if (nowMs < 0n || nowMs > MAX_TIMESTAMP_MS) {
      throw new RangeError(`UTC Unix ms out of 48-bit range: ${nowMs.toString()}`);
    }

    try {
      const res = await this.client.send(
        new UpdateItemCommand({
          TableName: this.tableName,
          Key: {
            counter_id: { S: this.counterKey }
          },
          UpdateExpression: "SET counter_val = if_not_exists(counter_val, :zero) + :one, updated_at_ms = :now",
          ConditionExpression: "attribute_not_exists(counter_val) OR counter_val < :max_val",
          ExpressionAttributeValues: {
            ":zero": { N: "0" },
            ":one": { N: "1" },
            ":max_val": { N: MAX_COUNTER_62.toString() },
            ":now": { N: nowMs.toString() }
          },
          ReturnValues: "UPDATED_NEW"
        })
      );

      const counterStr = res.Attributes?.counter_val?.N;
      if (!counterStr) {
        throw new Error("DynamoDB counter authority did not return counter_val");
      }

      const counterBig = BigInt(counterStr);
      const guid = encodeSafiUuidV8(nowMs, counterBig);
      return {
        guid,
        counter: counterBig.toString(),
        timestampMs: nowMs.toString()
      };
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) {
        throw new Error("GUID counter authority overflow: 62-bit counter reached maximum; issuance halted");
      }
      throw err;
    }
  }

  async getHighWaterMark(): Promise<string> {
    const res = await this.client.send(
      new GetItemCommand({
        TableName: this.tableName,
        Key: { counter_id: { S: this.counterKey } },
        ConsistentRead: true
      })
    );
    return res.Item?.counter_val?.N ?? "0";
  }
}
