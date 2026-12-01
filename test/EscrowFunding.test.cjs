const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const fs = require("fs");
const Module = require("module");
const path = require("path");
const ts = require("typescript");
const { decodeFunctionData, encodeFunctionData } = require("viem");

const ROOT_DIR = path.resolve(__dirname, "..");

/**
 * Load a TypeScript module directly from this repository (resolving `@/` path
 * aliases to the repo root) so tests execute the real production code rather
 * than mirrored copies.
 */
function loadTsModule(relativePath, cache = new Map()) {
  const fullPath = path.resolve(ROOT_DIR, relativePath);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;

  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = new Module(fullPath, module);
  cache.set(fullPath, mod);
  mod.filename = fullPath;
  mod.paths = Module._nodeModulePaths(path.dirname(fullPath));

  const originalRequire = mod.require.bind(mod);
  mod.require = (request) => {
    if (request.startsWith("@/")) {
      const target = request.slice(2);
      const tsPath = target.endsWith(".ts") ? target : `${target}.ts`;
      return loadTsModule(tsPath, cache);
    }
    return originalRequire(request);
  };

  mod._compile(outputText, fullPath);
  return mod.exports;
}

describe("Escrow funding routing & ABI execution (lib/escrow.ts)", function () {
  const escrow = loadTsModule("lib/escrow.ts");
  const TASK_UUID = "a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d";
  const TASK_BYTES32 =
    "0xa1b2c3d4e5f67a8b9c0d1e2f3a4b5c6d00000000000000000000000000000000";

  async function deployV1Fixture() {
    const [owner, resolver, treasury, payer] = await ethers.getSigners();
    const MockUSDC = await ethers.getContractFactory("MockUSDC");
    const token = await MockUSDC.deploy();
    await token.waitForDeployment();

    const EscrowV1 = await ethers.getContractFactory("BountixEscrowV1");
    const v1 = await EscrowV1.deploy(
      await token.getAddress(),
      resolver.address,
      treasury.address,
    );
    await v1.waitForDeployment();

    await token.mint(payer.address, 1_000_000_000n); // 1,000 USDC
    await token.connect(payer).approve(await v1.getAddress(), 1_000_000_000n);

    return { owner, resolver, treasury, payer, token, v1 };
  }

  describe("buildEscrowFundCall for FCFS (BountixEscrowV2)", function () {
    it("targets BountixEscrowV2.fundFCFSEscrow with 4 args derived from rewardAmount and winnerCount", function () {
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 10,
        rewardMode: "fcfs",
        winnerCount: 5,
      });

      expect(call.address).to.equal(escrow.ESCROW_V2_CONTRACT_ADDRESS);
      expect(call.functionName).to.equal("fundFCFSEscrow");
      expect(call.args).to.deep.equal([
        TASK_BYTES32,
        50_000_000n, // budget = 50 USDC
        10_000_000n, // rewardPerWinner = 10 USDC
        5n,          // maxWinners = 5
      ]);
      expect(call.approveAmount).to.equal(50_000_000n);
      expect(call.displayAmount).to.equal(50);

      const calldata = encodeFunctionData({
        abi: call.abi,
        functionName: call.functionName,
        args: call.args,
      });
      const expectedSelector = ethers
        .id("fundFCFSEscrow(bytes32,uint256,uint256,uint256)")
        .slice(0, 10);
      expect(calldata.slice(0, 10)).to.equal(expectedSelector);

      const decoded = decodeFunctionData({
        abi: escrow.ESCROW_V2_FUND_FCFS_ABI,
        data: calldata,
      });
      expect(decoded.functionName).to.equal("fundFCFSEscrow");
      expect(decoded.args).to.deep.equal([
        TASK_BYTES32,
        50_000_000n,
        10_000_000n,
        5n,
      ]);
    });

    it("supports explicit FCFS budget, rewardPerWinner, and maxWinners overrides", function () {
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 1,
        rewardMode: "fcfs",
        winnerCount: 1,
        fcfsBudget: 100,
        fcfsRewardPerWinner: 12.5,
        fcfsMaxWinners: 8,
      });

      expect(call.address).to.equal(escrow.ESCROW_V2_CONTRACT_ADDRESS);
      expect(call.functionName).to.equal("fundFCFSEscrow");
      expect(call.args).to.deep.equal([
        TASK_BYTES32,
        100_000_000n,
        12_500_000n,
        8n,
      ]);
      expect(call.approveAmount).to.equal(100_000_000n);
      expect(call.displayAmount).to.equal(100);
    });

    it("defaults FCFS maxWinners to 1 when winnerCount is missing or invalid", function () {
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 25,
        rewardMode: "fcfs",
        winnerCount: 0,
      });

      expect(call.args).to.deep.equal([
        TASK_BYTES32,
        25_000_000n,
        25_000_000n,
        1n,
      ]);
      expect(call.approveAmount).to.equal(25_000_000n);
    });

    it("encodes calldata incompatible with BountixEscrowV1 (does not call V1 fundEscrow)", async function () {
      const { payer, v1 } = await loadFixture(deployV1Fixture);
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 10,
        rewardMode: "fcfs",
        winnerCount: 3,
      });

      const calldata = encodeFunctionData({
        abi: call.abi,
        functionName: call.functionName,
        args: call.args,
      });

      await expect(
        payer.sendTransaction({
          to: await v1.getAddress(),
          data: calldata,
        }),
      ).to.be.revertedWith("No ETH accepted");
    });
  });

  describe("buildEscrowFundCall for fixed & raffle (BountixEscrowV1 on-chain execution)", function () {
    it("executes fixed funding calldata directly against deployed BountixEscrowV1", async function () {
      const { payer, token, v1 } = await loadFixture(deployV1Fixture);
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 42.5,
        rewardMode: "fixed",
        winnerCount: 3, // ignored in fixed mode
      });

      expect(call.address).to.equal(escrow.ESCROW_V1_CONTRACT_ADDRESS);
      expect(call.functionName).to.equal("fundEscrow");
      expect(call.args).to.deep.equal([TASK_BYTES32, 42_500_000n]);
      expect(call.approveAmount).to.equal(42_500_000n);
      expect(call.displayAmount).to.equal(42.5);

      const calldata = encodeFunctionData({
        abi: call.abi,
        functionName: call.functionName,
        args: call.args,
      });

      await expect(
        payer.sendTransaction({
          to: await v1.getAddress(),
          data: calldata,
        }),
      ).to.changeTokenBalances(token, [payer, v1], [-42_500_000n, 42_500_000n]);

      const stored = await v1.escrows(TASK_BYTES32);
      expect(stored.payer).to.equal(payer.address);
      expect(stored.amount).to.equal(42_500_000n);
      expect(stored.kind).to.equal(1n); // EscrowKind.Single
      expect(stored.state).to.equal(1n); // EscrowState.Funded
    });

    it("executes raffle funding calldata directly against deployed BountixEscrowV1", async function () {
      const { payer, token, v1 } = await loadFixture(deployV1Fixture);
      const call = escrow.buildEscrowFundCall({
        taskId: TASK_UUID,
        rewardAmount: 15,
        rewardMode: "raffle",
        winnerCount: 4,
      });

      expect(call.address).to.equal(escrow.ESCROW_V1_CONTRACT_ADDRESS);
      expect(call.functionName).to.equal("fundRaffleEscrow");
      expect(call.args).to.deep.equal([TASK_BYTES32, 60_000_000n]);
      expect(call.approveAmount).to.equal(60_000_000n);
      expect(call.displayAmount).to.equal(60);

      const calldata = encodeFunctionData({
        abi: call.abi,
        functionName: call.functionName,
        args: call.args,
      });

      await expect(
        payer.sendTransaction({
          to: await v1.getAddress(),
          data: calldata,
        }),
      ).to.changeTokenBalances(token, [payer, v1], [-60_000_000n, 60_000_000n]);

      const stored = await v1.escrows(TASK_BYTES32);
      expect(stored.payer).to.equal(payer.address);
      expect(stored.amount).to.equal(60_000_000n);
      expect(stored.kind).to.equal(2n); // EscrowKind.Raffle
      expect(stored.state).to.equal(1n); // EscrowState.Funded
    });
  });

  describe("escrowContractForTask and uuidToBytes32 (real lib/escrow.ts)", function () {
    it("resolves FCFS tasks to BountixEscrowV2 regardless of legacy fallback", function () {
      expect(
        escrow.escrowContractForTask({
          escrowContractAddress: null,
          escrowTxHash: "0x123",
          rewardMode: "fcfs",
        }),
      ).to.equal(escrow.ESCROW_V2_CONTRACT_ADDRESS);
    });

    it("uses recorded escrowContractAddress when explicitly stored", function () {
      const customAddress = "0x1111111111111111111111111111111111111111";
      expect(
        escrow.escrowContractForTask({
          escrowContractAddress: customAddress,
          escrowTxHash: "0xabc",
          rewardMode: "fixed",
        }),
      ).to.equal(customAddress);
    });

    it("falls back to BountixEscrowV0 for legacy funded tasks missing recorded address", function () {
      expect(
        escrow.escrowContractForTask({
          escrowContractAddress: null,
          escrowTxHash: "0xoldhash",
          rewardMode: "fixed",
        }),
      ).to.equal(escrow.ESCROW_V0_CONTRACT_ADDRESS);
    });

    it("defaults to active BountixEscrowV1 when not yet funded", function () {
      expect(
        escrow.escrowContractForTask({
          escrowContractAddress: null,
          escrowTxHash: null,
          rewardMode: "fixed",
        }),
      ).to.equal(escrow.ESCROW_V1_CONTRACT_ADDRESS);
    });

    it("converts RFC 4122 UUIDs deterministically and rejects invalid inputs", function () {
      expect(escrow.uuidToBytes32(TASK_UUID)).to.equal(TASK_BYTES32);
      expect(() => escrow.uuidToBytes32("not-a-valid-uuid")).to.throw(
        /Invalid task UUID/,
      );
    });
  });

  describe("component wiring invariants", function () {
    it("wires EscrowFundPanel to buildEscrowFundCall and passes rewardMode through TaskDetailPage", function () {
      const fundPanelSource = fs.readFileSync(
        path.join(ROOT_DIR, "components/marketplace/escrow-fund-panel.tsx"),
        "utf8",
      );
      const taskDetailPageSource = fs.readFileSync(
        path.join(ROOT_DIR, "app/tasks/[id]/page.tsx"),
        "utf8",
      );

      expect(fundPanelSource).to.include("buildEscrowFundCall");
      expect(fundPanelSource).to.include('fundCall.functionName === "fundFCFSEscrow"');
      expect(taskDetailPageSource).to.include("rewardMode={dbTask.reward_mode}");
    });
  });
});
