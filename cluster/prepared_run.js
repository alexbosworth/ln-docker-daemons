/** The test run that this process prepared, which only this process removes

  {
    [claim]: <Preparing Call Claim Object>
    [cleaning]: [<Waiting For the Clean Up Going On Function>]
    [directory]: <Templates Directory Path String>
    [docker]: {
      <Docker Variable Name String>: <Value Before the Run String>
    }
    [is_cancelled]: <Clean Up Cancelled the Starting Run Bool>
    [proxy]: {
      close: ({}, [cbk]) => <Stop the Proxy Promise>
      host: <Proxy Docker Host String>
      stop: ({}, [cbk]) => <Refuse Creates, Wait For Creates Going On Promise>
    }
    [starting]: [<Clean Up Waiting For the Run to Stop Starting Function>]
  }
*/
module.exports = {};
