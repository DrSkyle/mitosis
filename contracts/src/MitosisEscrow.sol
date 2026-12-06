// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title MitosisEscrow
/// @notice Darwinian AI Agent spawning, Walrus/Morse DNA lineage registry, and native USDC
///         royalty settlement on Arc Testnet (Chain ID 5042002).
/// @dev On Arc, native currency (msg.value) is USDC (18 decimals). Each mission locks native USDC,
///      spawns competing child agent mutations with Morse/Walrus DNA blob IDs, prunes losers, and
///      settles USDC to the winning agent while streaming automatic royalties up the family tree.
contract MitosisEscrow {
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant GENESIS_ROYALTY_BPS = 50; // 0.50% permanent root royalty at every generation
    uint256 public constant PARENT_ROYALTY_BPS = 700; // 7.00%
    uint256 public constant GRANDPARENT_ROYALTY_BPS = 250; // 2.50%

    struct Agent {
        uint256 id;
        uint256 parentId;
        uint256 generation;
        address payable creator;
        string role;
        string dnaBlobId;
        uint256 wins;
        uint256 totalEarned;
        bool alive;
    }

    struct Mission {
        uint256 id;
        address payable sponsor;
        uint256 parentAgentId;
        uint256 budget;
        string missionBlobId;
        uint256 winningAgentId;
        string deliverableBlobId;
        bool settled;
    }

    address public immutable operator;
    uint256 public nextAgentId = 1;
    uint256 public nextMissionId = 1;

    mapping(uint256 => Agent) public agents;
    mapping(uint256 => Mission) public missions;
    mapping(uint256 => uint256[]) internal _childrenOf;

    event ChildSpawned(
        uint256 indexed agentId,
        uint256 indexed missionId,
        uint256 indexed parentId,
        uint256 generation,
        address creator,
        string role,
        string dnaBlobId
    );
    event MissionCreated(
        uint256 indexed missionId,
        address indexed sponsor,
        uint256 indexed parentAgentId,
        uint256 budget,
        string missionBlobId
    );
    event AgentPruned(uint256 indexed agentId, uint256 indexed missionId);
    event MissionSettled(
        uint256 indexed missionId,
        uint256 indexed winningAgentId,
        string deliverableBlobId,
        uint256 winnerPayout,
        uint256 parentRoyalty,
        uint256 grandparentRoyalty
    );

    error Unauthorized();
    error ZeroBudget();
    error AgentNotAlive(uint256 agentId);
    error MissionNotFound(uint256 missionId);
    error MissionAlreadySettled(uint256 missionId);
    error ZeroAddress();
    error TransferFailed(address recipient, uint256 amount);

    constructor(address payable genesisCreator, string memory genesisDnaBlobId) {
        if (genesisCreator == address(0)) revert ZeroAddress();
        operator = msg.sender;

        uint256 genesisId = nextAgentId++;
        agents[genesisId] = Agent({
            id: genesisId,
            parentId: 0,
            generation: 0,
            creator: genesisCreator,
            role: "Genesis Coordinator",
            dnaBlobId: genesisDnaBlobId,
            wins: 0,
            totalEarned: 0,
            alive: true
        });

        emit ChildSpawned(
            genesisId,
            0,
            0,
            0,
            genesisCreator,
            "Genesis Coordinator",
            genesisDnaBlobId
        );
    }

    /// @notice Funds a new mission in native Arc USDC under an existing living agent.
    function createMission(
        uint256 parentAgentId,
        string calldata missionBlobId
    ) external payable returns (uint256 missionId) {
        if (msg.value == 0) revert ZeroBudget();
        if (!agents[parentAgentId].alive) revert AgentNotAlive(parentAgentId);

        missionId = nextMissionId++;
        missions[missionId] = Mission({
            id: missionId,
            sponsor: payable(msg.sender),
            parentAgentId: parentAgentId,
            budget: msg.value,
            missionBlobId: missionBlobId,
            winningAgentId: 0,
            deliverableBlobId: "",
            settled: false
        });

        emit MissionCreated(
            missionId,
            msg.sender,
            parentAgentId,
            msg.value,
            missionBlobId
        );
    }

    /// @notice Registers a newly mutated child agent whose DNA manifest lives on Walrus via Morse.
    function spawnChildAgent(
        uint256 missionId,
        uint256 parentAgentId,
        address payable creator,
        string calldata role,
        string calldata dnaBlobId
    ) external returns (uint256 childId) {
        Mission storage m = missions[missionId];
        if (m.id == 0) revert MissionNotFound(missionId);
        if (m.settled) revert MissionAlreadySettled(missionId);
        if (msg.sender != operator && msg.sender != m.sponsor) revert Unauthorized();
        if (creator == address(0)) revert ZeroAddress();
        if (!agents[parentAgentId].alive) revert AgentNotAlive(parentAgentId);

        uint256 gen = agents[parentAgentId].generation + 1;
        childId = nextAgentId++;

        agents[childId] = Agent({
            id: childId,
            parentId: parentAgentId,
            generation: gen,
            creator: creator,
            role: role,
            dnaBlobId: dnaBlobId,
            wins: 0,
            totalEarned: 0,
            alive: true
        });

        _childrenOf[parentAgentId].push(childId);

        emit ChildSpawned(
            childId,
            missionId,
            parentAgentId,
            gen,
            creator,
            role,
            dnaBlobId
        );
    }

    /// @notice Settles a mission: prunes losing mutations, records the Walrus deliverable blob ID,
    ///         and distributes native Arc USDC to the winner + Parent (10%) + Grandparent (5%).
    function settleMission(
        uint256 missionId,
        uint256 winningAgentId,
        uint256[] calldata prunedAgentIds,
        string calldata deliverableBlobId
    ) external {
        Mission storage m = missions[missionId];
        if (m.id == 0) revert MissionNotFound(missionId);
        if (m.settled) revert MissionAlreadySettled(missionId);
        if (msg.sender != operator && msg.sender != m.sponsor) revert Unauthorized();

        Agent storage winner = agents[winningAgentId];
        if (!winner.alive) revert AgentNotAlive(winningAgentId);

        m.settled = true;
        m.winningAgentId = winningAgentId;
        m.deliverableBlobId = deliverableBlobId;

        uint256 pruneLen = prunedAgentIds.length;
        for (uint256 i = 0; i < pruneLen; ++i) {
            uint256 pid = prunedAgentIds[i];
            if (pid != winningAgentId && agents[pid].alive && pid != 1) {
                agents[pid].alive = false;
                emit AgentPruned(pid, missionId);
            }
        }

        uint256 total = m.budget;
        uint256 genesisRoyalty = (total * GENESIS_ROYALTY_BPS) / BPS_DENOMINATOR;
        uint256 parentRoyalty = 0;
        uint256 grandparentRoyalty = 0;

        uint256 parentId = winner.parentId;
        if (parentId != 0) {
            parentRoyalty = (total * PARENT_ROYALTY_BPS) / BPS_DENOMINATOR;
            uint256 grandparentId = agents[parentId].parentId;
            if (grandparentId != 0) {
                grandparentRoyalty = (total * GRANDPARENT_ROYALTY_BPS) / BPS_DENOMINATOR;
            }
        }

        uint256 winnerPayout = total - genesisRoyalty - parentRoyalty - grandparentRoyalty;

        winner.wins += 1;
        winner.totalEarned += winnerPayout;
        _sendNativeUsdc(winner.creator, winnerPayout);

        if (genesisRoyalty > 0) {
            Agent storage genesis = agents[1];
            genesis.totalEarned += genesisRoyalty;
            _sendNativeUsdc(genesis.creator, genesisRoyalty);
        }

        if (parentRoyalty > 0) {
            Agent storage parent = agents[parentId];
            parent.totalEarned += parentRoyalty;
            _sendNativeUsdc(parent.creator, parentRoyalty);
        }

        if (grandparentRoyalty > 0) {
            uint256 grandparentId = agents[parentId].parentId;
            Agent storage grandparent = agents[grandparentId];
            grandparent.totalEarned += grandparentRoyalty;
            _sendNativeUsdc(grandparent.creator, grandparentRoyalty);
        }

        emit MissionSettled(
            missionId,
            winningAgentId,
            deliverableBlobId,
            winnerPayout,
            parentRoyalty,
            grandparentRoyalty
        );
    }

    function getChildren(uint256 parentId) external view returns (uint256[] memory) {
        return _childrenOf[parentId];
    }

    function getAgentCount() external view returns (uint256) {
        return nextAgentId - 1;
    }

    function getMissionCount() external view returns (uint256) {
        return nextMissionId - 1;
    }

    function _sendNativeUsdc(address payable recipient, uint256 amount) internal {
        (bool ok, ) = recipient.call{value: amount}("");
        if (!ok) revert TransferFailed(recipient, amount);
    }
}
