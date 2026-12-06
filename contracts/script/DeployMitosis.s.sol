// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {MitosisEscrow} from "../src/MitosisEscrow.sol";

contract DeployMitosis is Script {
    function run() external returns (MitosisEscrow escrow) {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        address payable genesisCreator = payable(
            vm.envOr("GENESIS_CREATOR", address(0xaE4f2639458a4b3B45625a12d6Eb9A53a21E1860))
        );
        string memory genesisDna = vm.envOr("GENESIS_DNA_BLOB_ID", string("morse_genesis_v1"));

        vm.startBroadcast(deployerPrivateKey);
        escrow = new MitosisEscrow(genesisCreator, genesisDna);
        vm.stopBroadcast();

        console2.log("MitosisEscrow deployed on Arc Testnet at:", address(escrow));
        console2.log("Operator / Genesis Creator:", genesisCreator);
    }
}
