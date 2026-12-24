import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { allocateOnlineReference } from "../src/reference-allocation.js";
const db=env.DDL_DB;
describe("PT TPB online-only reference allocation", () => {
  it("allocates separate sequential Ticket and Batch references", async () => {
    expect(await allocateOnlineReference(db,"TICKET",2098)).toBe("TPB-TKT-2098-000001");
    expect(await allocateOnlineReference(db,"TICKET",2098)).toBe("TPB-TKT-2098-000002");
    expect(await allocateOnlineReference(db,"BATCH",2098)).toBe("TPB-MOB-2098-000001");
  });
  it("starts a new sequence on year rollover", async () => expect(await allocateOnlineReference(db,"TICKET",2099)).toBe("TPB-TKT-2099-000001"));
  it("rejects unsupported kinds and invalid years", async () => { await expect(allocateOnlineReference(db,"GROUP",2098)).rejects.toThrow(); await expect(allocateOnlineReference(db,"TICKET",1999)).rejects.toThrow(); });
  it("serializes concurrent allocations without duplicates", async () => {
    const values=await Promise.all(Array.from({length:20},()=>allocateOnlineReference(db,"BATCH",2100)));
    expect(new Set(values).size).toBe(20);
    expect(values.sort()).toEqual(Array.from({length:20},(_,i)=>"TPB-MOB-2100-"+String(i+1).padStart(6,"0")));
  });
});