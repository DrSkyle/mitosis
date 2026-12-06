// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {MitosisEscrow} from "../src/MitosisEscrow.sol";

contract MitosisEscrowTest is Test {
    MitosisEscrow internal escrow;

    address payable internal genesisWallet = payable(makeAddr("genesisWallet"));
    address payable internal sponsor = payable(makeAddr("sponsor"));
    address payable internal child1Wallet = payable(makeAddr("child1Wallet"));
    address payable internal child2Wallet = payable(makeAddr("child2Wallet"));
    address payable internal grandChildWallet = payable(makeAddr("grandChildWallet"));

    function setUp() public {
        escrow = new MitosisEscrow(genesisWallet, "morse_genesis_blob_001");
        vm.deal(sponsor, 100 ether);
    }

    function test_GenesisAgentCreated() public view {
        assertEq(escrow.getAgentCount(), 1);
        (
            uint256 id,
            uint256 parentId,
            uint256 generation,
            address creator,
            string memory role,
            string memory dnaBlobId,
            uint256 wins,
            uint256 totalEarned,
            bool alive
        ) = escrow.agents(1);

        assertEq(id, 1);
        assertEq(parentId, 0);
        assertEq(generation, 0);
        assertEq(creator, genesisWallet);
        assertEq(role, "Genesis Coordinator");
        assertEq(dnaBlobId, "morse_genesis_blob_001");
        assertEq(wins, 0);
        assertEq(totalEarned, 0);
        assertTrue(alive);
    }

    function test_Gen1DarwinianSettlementAndParentRoyalty() public {
        vm.prank(sponsor);
        uint256 missionId = escrow.createMission{value: 10 ether}(1, "walrus_mission_001");
        assertEq(missionId, 1);

        uint256 c1 = escrow.spawnChildAgent(
            missionId,
            1,
            child1Wallet,
            "Formal Security Auditor",
            "walrus_dna_child_1"
        );
        uint256 c2 = escrow.spawnChildAgent(
            missionId,
            1,
            child2Wallet,
            "Adversarial Exploit Hunter",
            "walrus_dna_child_2"
        );

        uint256[] memory pruned = new uint256[](1);
        pruned[0] = c2;

        escrow.settleMission(missionId, c1, pruned, "walrus_deliverable_001");

        // Gen-1 winner gets 92.5% (9.25), Genesis gets 7% parent + 0.5% root (0.75)
        assertEq(child1Wallet.balance, 9.25 ether);
        assertEq(genesisWallet.balance, 0.75 ether);
        assertEq(child2Wallet.balance, 0);

        (, , , , , , uint256 c1Wins, uint256 c1Earned, bool c1Alive) = escrow.agents(c1);
        (, , , , , , , , bool c2Alive) = escrow.agents(c2);
        assertEq(c1Wins, 1);
        assertEq(c1Earned, 9.25 ether);
        assertTrue(c1Alive);
        assertFalse(c2Alive);
    }

    function test_Gen2LineageStreamsParentAndGrandparentRoyalties() public {
        // Gen-1 spawn & win
        vm.prank(sponsor);
        uint256 m1 = escrow.createMission{value: 10 ether}(1, "walrus_m1");
        uint256 gen1Winner = escrow.spawnChildAgent(m1, 1, child1Wallet, "Auditor Gen1", "dna_g1");
        escrow.settleMission(m1, gen1Winner, new uint256[](0), "deliv_1");

        // Gen-2 mission funded under Gen-1 winner
        vm.prank(sponsor);
        uint256 m2 = escrow.createMission{value: 20 ether}(gen1Winner, "walrus_m2");
        uint256 gen2Winner = escrow.spawnChildAgent(
            m2,
            gen1Winner,
            grandChildWallet,
            "Auditor Gen2 Mutated",
            "dna_g2"
        );

        uint256 genesisBefore = genesisWallet.balance;
        uint256 child1Before = child1Wallet.balance;

        escrow.settleMission(m2, gen2Winner, new uint256[](0), "deliv_2");

        // 20 USDC split: 90% (18) to Gen-2 winner, 7% (1.4) to Gen-1 parent, 2.5% (0.5) grandparent + 0.5% (0.1) root = 0.6 to Genesis
        assertEq(grandChildWallet.balance, 18 ether);
        assertEq(child1Wallet.balance - child1Before, 1.4 ether);
        assertEq(genesisWallet.balance - genesisBefore, 0.6 ether);
    }

    function test_CannotCreateMissionUnderPrunedAgent() public {
        vm.prank(sponsor);
        uint256 m1 = escrow.createMission{value: 1 ether}(1, "m1");
        uint256 winner = escrow.spawnChildAgent(m1, 1, child1Wallet, "Winner", "dna_w");
        uint256 loser = escrow.spawnChildAgent(m1, 1, child2Wallet, "Loser", "dna_l");

        uint256[] memory pruned = new uint256[](1);
        pruned[0] = loser;
        escrow.settleMission(m1, winner, pruned, "deliv_1");

        vm.prank(sponsor);
        vm.expectRevert(abi.encodeWithSelector(MitosisEscrow.AgentNotAlive.selector, loser));
        escrow.createMission{value: 1 ether}(loser, "m2");
    }
}
